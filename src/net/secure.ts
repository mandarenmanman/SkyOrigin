import { ml_kem768_x25519 as xwing } from '@noble/post-quantum/hybrid.js'
import { chacha20poly1305 } from '@noble/ciphers/chacha.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { hkdf } from '@noble/hashes/hkdf.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { utf8, encode, decode, sized } from './codec.ts'

export const suite = 'SkyOrigin/0.2/XWing/HKDF-SHA256/ChaCha20-Poly1305'
export const publicBytes = 1216
export const cipherBytes = 1120
export const exchangeKeys = () => xwing.keygen()
export function encapsulate(peer: string) {
  if (!sized(peer, publicBytes)) throw Error('混合协商公钥不符')
  const { sharedSecret, cipherText } = xwing.encapsulate(decode(peer))
  return { sharedSecret, cipher: encode(cipherText) }
}
export function decapsulate(cipher: string, secret: Uint8Array) {
  if (!sized(cipher, cipherBytes)) throw Error('混合协商密文不符')
  return xwing.decapsulate(decode(cipher), secret)
}
const label = (context: unknown[]) => sha256(utf8.encode(JSON.stringify([suite, ...context])))
const kdf = (secret: Uint8Array, salt: Uint8Array, use: string) =>
  hkdf(sha256, secret, salt, utf8.encode(suite + '/' + use), 32)
export function reunionKeys(secret: Uint8Array, context: unknown[]) {
  if (secret.length !== 32 || !secret.some(Boolean)) throw Error('缺少重连凭证')
  const salt = label(context)
  return { topic: encode(kdf(secret, salt, 'reunion-topic')), secret: kdf(secret, salt, 'reunion-presence') }
}
const zeroIv = new Uint8Array(12)
// Single-use KEM output per message. For a reused invitation secret, supply
// an independent fresh 24-byte salt and carry it alongside the ciphertext.
export function sealOnce(secret: Uint8Array, context: unknown[], plain: string) {
  return sealBytesOnce(secret, context, utf8.encode(plain))
}
export function sealBytesOnce(secret: Uint8Array, context: unknown[], plain: Uint8Array) {
  const salt = crypto.getRandomValues(new Uint8Array(24))
  const associated = label(context)
  const key = kdf(secret, salt, 'one-shot')
  try {
    return encode(concatBytes(salt, chacha20poly1305(key, zeroIv, associated).encrypt(plain)))
  } finally {
    key.fill(0)
  }
}
export function openOnce(secret: Uint8Array, context: unknown[], cipher: string) {
  const value = openBytesOnce(secret, context, cipher)
  return new TextDecoder('utf-8', { fatal: true }).decode(value)
}
export function openBytesOnce(secret: Uint8Array, context: unknown[], cipher: string) {
  const data = decode(cipher)
  if (data.length < 40) throw Error('密文不完整')
  const key = kdf(secret, data.subarray(0, 24), 'one-shot')
  try {
    return chacha20poly1305(key, zeroIv, label(context)).decrypt(data.subarray(24))
  } finally {
    key.fill(0)
  }
}

// Ordered reliable links use a separate traffic secret in each direction.
// An implicit sequence forbids skipped/replayed frames. Ratchet even on long
// sessions and erase each prior epoch. Every connection uses a fresh KEM.
const epoch = 4096
export const fragmentSize = 48 * 1024
const headerLength = 6
export const frameLimit = fragmentSize + headerLength + 16
export const messageLimit = 1024 * 1024
export const dataPrefix = 'SkyOrigin/0.2/data\n'
class Traffic {
  private key: Uint8Array
  private n = 0
  private context: Uint8Array
  constructor(root: Uint8Array, context: Uint8Array, direction: string) {
    this.context = context
    this.key = kdf(root, context, direction)
  }
  private next() {
    this.n++
    if (this.n % epoch === 0) {
      const old = this.key
      this.key = kdf(old, this.context, 'next')
      old.fill(0)
    }
  }
  private aead(header: Uint8Array) {
    if (this.n >= 0xffffffff) throw Error('请重新连接以更新密钥')
    const iv = new Uint8Array(12)
    new DataView(iv.buffer).setUint32(8, this.n)
    return chacha20poly1305(this.key, iv, concatBytes(this.context, header))
  }
  seal(data: Uint8Array, more: boolean) {
    const h = new Uint8Array(headerLength)
    h[0] = 2
    h[1] = Number(more)
    new DataView(h.buffer).setUint32(2, this.n)
    const frame = concatBytes(h, this.aead(h).encrypt(data))
    this.next()
    return frame
  }
  open(frame: Uint8Array) {
    if (
      frame.length < headerLength + 17 ||
      frame.length > frameLimit ||
      frame[0] !== 2 ||
      frame[1] > 1 ||
      new DataView(frame.buffer, frame.byteOffset, headerLength).getUint32(2) !== this.n
    )
      throw Error('加密消息顺序不符')
    const data = this.aead(frame.subarray(0, headerLength)).decrypt(frame.subarray(headerLength))
    this.next()
    return data
  }
  destroy() {
    this.key.fill(0)
  }
}

export class SecureStream {
  private tx: Traffic
  private rx: Traffic
  private closed = false
  private reunion?: Uint8Array
  private size = 0
  private chunks: Uint8Array[] = []
  private maximum: number
  constructor(shared: Uint8Array, context: unknown[], initiator: boolean, maximum = messageLimit) {
    const binding = label(context)
    this.maximum = maximum
    this.reunion = kdf(shared, binding, 'reunion')
    this.tx = new Traffic(shared, binding, initiator ? 'init' : 'reply')
    this.rx = new Traffic(shared, binding, initiator ? 'reply' : 'init')
  }
  takeReunionKey() {
    const value = this.reunion
    this.reunion = undefined
    return value
  }
  encode(text: string) {
    if (this.closed || !text || text.length > this.maximum) throw Error('消息过长或连接已结束')
    const data = utf8.encode(dataPrefix + text)
    if (data.length > this.maximum) throw Error('消息过长')
    const result: Uint8Array<ArrayBuffer>[] = []
    for (let i = 0; i < data.length; i += fragmentSize) {
      result.push(this.tx.seal(data.subarray(i, i + fragmentSize), i + fragmentSize < data.length))
    }
    return result
  }
  decode(frame: Uint8Array) {
    if (this.closed) throw Error('连接已结束')
    try {
      const part = this.rx.open(frame)
      this.size += part.length
      if (this.size > this.maximum || (frame[1] && part.length !== fragmentSize))
        throw Error('分块不符合约定')
      this.chunks.push(part)
      if (frame[1]) return undefined
      const raw = new TextDecoder('utf-8', { fatal: true }).decode(
        this.chunks.length === 1 ? part : concatBytes(...this.chunks),
      )
      this.chunks = []
      this.size = 0
      if (!raw.startsWith(dataPrefix)) throw Error('加密消息类型不符')
      return raw.slice(dataPrefix.length)
    } catch {
      this.close()
      throw Error('消息认证失败，已停止通信')
    }
  }
  close() {
    this.closed = true
    this.tx.destroy()
    this.rx.destroy()
    this.reunion?.fill(0)
    this.reunion = undefined
    this.size = 0
    this.chunks = []
  }
}

// The untrusted first two hellos contain fresh public material only. The
// signed, encrypted proofs confirm the ordered KEM transcript before play.
export class Handshake {
  private material?: ReturnType<typeof exchangeKeys>
  private used = false
  stream?: SecureStream
  start() {
    if (this.used) throw Error('重复协商')
    this.used = true
    this.material = exchangeKeys()
    return encode(this.material.publicKey)
  }
  respond(value: string, context: unknown[], maximum = messageLimit) {
    if (this.used) throw Error('重复协商')
    this.used = true
    const { cipher, sharedSecret } = encapsulate(value)
    try {
      this.stream = new SecureStream(sharedSecret, ['data', ...context, value, cipher], false, maximum)
      return cipher
    } finally {
      sharedSecret.fill(0)
    }
  }
  finish(value: string, context: unknown[], maximum = messageLimit) {
    const m = this.material
    if (!m) throw Error('缺少本次协商密钥')
    this.material = undefined
    try {
      const secret = decapsulate(value, m.secretKey)
      try {
        this.stream = new SecureStream(
          secret,
          ['data', ...context, encode(m.publicKey), value],
          true,
          maximum,
        )
      } finally {
        secret.fill(0)
      }
    } finally {
      m.secretKey.fill(0)
    }
  }
  close() {
    this.material?.secretKey.fill(0)
    this.material = undefined
    this.stream?.close()
  }
}
