import { concatBytes } from '@noble/hashes/utils.js'
import { detachedLength, joinProof, signatureLength, splitProof } from '../net/identity.ts'
import { publicBytes } from '../net/secure.ts'
import { decode, encode, exact, parse, utf8, type Data } from '../net/protocol.ts'

// The JSON header comes last. All preceding fields have fixed lengths. There
// is no compression dictionary, decompressor or length derived from a peer.
// A departure can reference only a public key pair already verified in this
// same room. A cold receiver cannot interpret it as a presence or a login.
export function packDeparture(proof: string, seq: number) {
  const { signatures } = splitProof(proof)
  return concatBytes(signatures, utf8.encode(String(seq)))
}

export function unpackDeparture(bytes: Uint8Array, issuer: string) {
  const num = decoder.decode(bytes.subarray(detachedLength))
  if (!/^[1-9][0-9]{0,15}$/.test(num)) throw Error('离线序号不符')
  return { proof: joinProof(issuer, bytes.subarray(0, detachedLength)), seq: Number(num) }
}

const decoder = new TextDecoder('utf-8', { fatal: true })
const delegatedBytes = 1952
const prefix = signatureLength + publicBytes + delegatedBytes
type Presence = {
  op: string
  seq: number
  proof: string
  exchange: string
  verifyKey: string
  key?: string
  islandId?: string
}

export function packBeacon({ proof, exchange, verifyKey, ...meta }: Presence) {
  return concatBytes(
    decode(proof),
    ...(meta.op === 'bye' ? [] : [decode(exchange), decode(verifyKey)]),
    utf8.encode(JSON.stringify(meta)),
  )
}
export function unpackBeacon(raw: Uint8Array, paired: boolean): Data {
  const active = raw.length > prefix
  const begin = active ? prefix : signatureLength
  if (raw.length <= begin || raw.length > begin + 512) throw Error('公告长度不符')
  const meta = parse(decoder.decode(raw.subarray(begin)), 512)
  if (!exact(meta, paired ? 'op seq' : 'op seq key islandId') || (meta.op === 'bye') === active)
    throw Error('公告字段不符')
  return {
    ...meta,
    proof: encode(raw.subarray(0, signatureLength)),
    exchange: active ? encode(raw.subarray(signatureLength, signatureLength + publicBytes)) : '',
    verifyKey: active ? encode(raw.subarray(signatureLength + publicBytes, prefix)) : '',
  }
}

const signalFields = 'protocol worldId type key islandId ticket to services sdp'
export function packDescription(raw: string, issuer: string) {
  const packet = parse(raw, 55000)
  if (typeof packet.data !== 'string') throw Error('缺少连接信息')
  const signal = parse(packet.data, 48000)
  if (!exact(signal, signalFields + ' signature') || typeof signal.signature !== 'string')
    throw Error('连接信息不完整')
  const { signature, ...rest } = signal
  const split = splitProof(signature)
  if (split.issuer !== issuer) throw Error('连接信息和当前身份不一致')
  // No signature bytes are recomputed. Only the public keys already in the
  // verified beacon and the fixed proof format byte are omitted.
  return concatBytes(split.signatures, utf8.encode(JSON.stringify({ ...packet, data: rest })))
}
export function unpackDescription(raw: Uint8Array, issuer: string): Data {
  if (raw.length <= detachedLength || raw.length > 55000) throw Error('连接信息长度不符')
  const packet = parse(decoder.decode(raw.subarray(detachedLength)), 55000)
  if (!exact(packet.data, signalFields)) throw Error('连接信息字段不符')
  const signature = joinProof(issuer, raw.subarray(0, detachedLength))
  return { ...packet, data: JSON.stringify({ ...packet.data, signature }) }
}
