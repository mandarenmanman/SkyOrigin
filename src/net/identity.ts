import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { safeId } from '../ids.ts'
import { decode, encode, sized, utf8 } from './codec.ts'

// A member ID commits to BOTH public keys. Proofs carry the keys, so archived
// receipts can be verified offline with no key server or mutable directory.
export const signatureSuite = 'SkyOrigin/0.2/Ed25519+ML-DSA-65'
const identityDomain = utf8.encode(signatureSuite + '/member\0')
const publicLength = 32 + 1952
export const signatureLength = 1 + publicLength + 64 + 3309
const format = 1

// A discovery room already holds the verified public keys. Only the wire
// representation changes. The complete proof still passes through verify().
export const detachedLength = signatureLength - 1 - publicLength
export function splitProof(signature: string) {
  const proof = decode(signature)
  if (proof.length !== signatureLength || proof[0] !== format) throw Error('签名格式不符')
  return { issuer: encode(proof.subarray(1, 1 + publicLength)), signatures: proof.subarray(1 + publicLength) }
}
export function joinProof(issuer: string, signatures: Uint8Array) {
  if (!sized(issuer, publicLength) || signatures.length !== detachedLength) throw Error('签名长度不符')
  return encode(concatBytes(Uint8Array.of(format), decode(issuer), signatures))
}
const memberId = (keys: Uint8Array) => encode(sha256(concatBytes(identityDomain, keys)))
export function signatureOK(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length === Math.ceil((signatureLength * 4) / 3) &&
    /^[\w-]+$/.test(value)
  )
}
export type Identity = {
  islandId: string
  key: string
  secret: CryptoKey
  issuer: string
  box: { wrapping: CryptoKey; iv: Uint8Array<ArrayBuffer>; wrapped: ArrayBuffer }
}
export async function createIdentity(islandId: string): Promise<Identity> {
  if (!safeId(islandId)) throw Error('岛屿编号无效')
  const pair = (await crypto.subtle.generateKey({ name: 'Ed25519' }, false, [
    'sign',
    'verify',
  ])) as CryptoKeyPair
  return bindIdentity(
    islandId,
    pair.privateKey,
    new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
  )
}

// The browser stores a non-exportable Ed25519 key and a non-exportable AES
// wrapping key. Never persist a raw ML-DSA signing key in IndexedDB.
export async function bindIdentity(
  islandId: string,
  secret: CryptoKey,
  ed: Uint8Array,
  seed?: Uint8Array,
): Promise<Identity> {
  if (
    !safeId(islandId) ||
    ed.length !== 32 ||
    secret.type !== 'private' ||
    secret.extractable ||
    secret.algorithm.name !== 'Ed25519'
  )
    throw Error('签名身份无效')
  const pq = ml_dsa65.keygen(seed)
  try {
    const keys = concatBytes(ed, pq.publicKey)
    const key = memberId(keys)
    const wrapping = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const wrapped = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: utf8.encode(key) },
      wrapping,
      pq.secretKey,
    )
    return { islandId, key, secret, issuer: encode(keys), box: { wrapping, iv, wrapped } }
  } finally {
    pq.secretKey.fill(0)
  }
}
const payload = (key: string, fields: unknown[]) => utf8.encode(JSON.stringify([signatureSuite, key, fields]))

export async function sign(id: Identity, fields: unknown[]) {
  const keys = decode(id.issuer)
  if (keys.length !== publicLength || memberId(keys) !== id.key) throw Error('岛主身份与签名密钥不符')
  const data = payload(id.key, fields)
  const ed = new Uint8Array(await crypto.subtle.sign('Ed25519', id.secret, data))
  const { wrapping, iv, wrapped } = id.box
  const temporary = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: utf8.encode(id.key) },
      wrapping,
      wrapped,
    ),
  )
  try {
    // Receipts are content-addressed and can be re-created after a crash.
    // Use the standard deterministic ML-DSA variant for stable evidence.
    const pq = ml_dsa65.sign(data, temporary, { extraEntropy: false })
    return encode(concatBytes(Uint8Array.of(format), keys, ed, pq))
  } finally {
    temporary.fill(0)
  }
}

export async function verify(key: string, fields: unknown[], signature: string) {
  if (!sized(key, 32) || !signatureOK(signature)) return false
  try {
    const proof = decode(signature)
    const keys = proof.subarray(1, 1 + publicLength)
    if (proof[0] !== format || proof.length !== signatureLength || memberId(keys) !== key) return false
    const data = payload(key, fields)
    const ed = await crypto.subtle.importKey('raw', keys.subarray(0, 32), 'Ed25519', false, ['verify'])
    const start = 1 + publicLength
    if (!(await crypto.subtle.verify('Ed25519', ed, proof.subarray(start, start + 64), data))) return false
    return ml_dsa65.verify(proof.subarray(start + 64), data, keys.subarray(32))
  } catch {
    return false
  }
}
