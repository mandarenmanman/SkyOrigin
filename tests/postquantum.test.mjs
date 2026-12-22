import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ml_kem768 } from '@noble/post-quantum/ml-kem.js'
import {
  createIdentity,
  signatureSuite,
  signatureOK,
  signatureLength,
  sign,
  verify,
} from '../src/net/identity.ts'
import {
  Handshake,
  frameLimit,
  fragmentSize,
  publicBytes,
  cipherBytes,
  sealOnce,
  openOnce,
} from '../src/net/secure.ts'
import { decode, encode, utf8, sized, nonce } from '../src/net/codec.ts'
import { protocol, makeCard, checkCard, greet, prove, checkProof } from '../src/net/protocol.ts'

const me = await createIdentity('shore')
const friend = await createIdentity('deck')
const fields = [protocol, 'world-01', 'card', me.islandId, me.key, '你好', 1, []]
const signature = await sign(me, fields)
const message = utf8.encode(JSON.stringify([signatureSuite, me.key, fields]))
const subtle = crypto.subtle

test('PQ01 非导出签名键和包裹键可跨结构化克隆重用，收据重签结果稳定', async () => {
  assert.equal(me.secret.extractable, false)
  assert.equal(me.box.wrapping.extractable, false)
  assert.equal(me.box.wrapping.algorithm.length, 256)
  await assert.rejects(subtle.exportKey('pkcs8', me.secret))
  await assert.rejects(subtle.exportKey('raw', me.box.wrapping))
  assert.equal(await sign(structuredClone(me), fields), signature)
  await assert.rejects(sign({ ...me, box: friend.box }, fields))
  const card = await makeCard(me, '云栈', 1)
  assert.doesNotMatch(JSON.stringify(card), /wrapped|wrapping|secret|issuer/)
  assert.ok(await checkCard(card))
  assert.equal(await checkCard({ ...card, protocol: 'SkyOrigin/0.1' }), false)
  assert.equal(await checkCard({ ...card, owner: friend.key }), false)
})
test('PQ02 身份绑定两把公钥，两份签名须同时通过，拒收旧式明文凭据', async () => {
  assert.ok(signatureOK(signature))
  assert.ok(await verify(me.key, fields, signature))
  assert.equal(await verify(friend.key, fields, signature), false)
  assert.equal(await verify(me.key, [...fields, 'other'], signature), false)
  const proof = decode(signature)
  assert.equal(proof.length, signatureLength)
  assert.equal(encode(proof.slice(1, 1985)), me.issuer)
  for (const part of [proof.slice(1985, 2049), proof.slice(2049), proof.slice(0, 2049)])
    assert.equal(await verify(me.key, fields, encode(part)), false)
  for (const index of [0, 1, 33, 1985, 2049, proof.length - 1]) {
    const changed = proof.slice()
    changed[index] ^= 1
    assert.equal(await verify(me.key, fields, encode(changed)), false)
  }
})
const nativePQ =
  typeof SubtleCrypto.supports === 'function' &&
  SubtleCrypto.supports('importKey', 'ML-DSA-65', 'raw-public') &&
  SubtleCrypto.supports('importKey', 'ML-KEM-768', 'raw-public')
test(
  'PQ03 Node WebCrypto 分别验证游戏 Ed25519 和 ML-DSA-65 签名，ML-KEM-768 与平台实现互通',
  { skip: !nativePQ },
  async () => {
    const proof = decode(signature)
    const ed = await subtle.importKey('raw', proof.slice(1, 33), 'Ed25519', false, ['verify'])
    const pq = await subtle.importKey('raw-public', proof.slice(33, 1985), 'ML-DSA-65', false, ['verify'])
    assert.ok(await subtle.verify('Ed25519', ed, proof.slice(1985, 2049), message))
    assert.ok(await subtle.verify('ML-DSA-65', pq, proof.slice(2049), message))
    const { secretKey, publicKey } = ml_kem768.keygen()
    try {
      const key = await subtle.importKey('raw-public', publicKey, 'ML-KEM-768', false, ['encapsulateBits'])
      const { sharedKey, ciphertext } = await subtle.encapsulateBits('ML-KEM-768', key)
      assert.deepEqual(
        ml_kem768.decapsulate(new Uint8Array(ciphertext), secretKey),
        new Uint8Array(sharedKey),
      )
    } finally {
      secretKey.fill(0)
    }
  },
)
function connect(context = ['data', nonce()]) {
  const a = new Handshake(),
    b = new Handshake()
  const pk = a.start()
  const ct = b.respond(pk, context)
  a.finish(ct, context)
  assert.ok(sized(pk, publicBytes) && sized(ct, cipherBytes))
  return { a, b, pk, ct }
}
test('PQ04 两个新会话使用不同的 X-Wing 临时公钥和封装结果，身份证明绑定双方协商内容', async () => {
  const one = connect(),
    two = connect()
  const a = { ...greet(me), exchange: one.pk }
  const b = { ...greet(friend), exchange: one.ct }
  assert.notEqual(one.pk, two.pk)
  assert.notEqual(one.ct, two.ct)
  const proof = await prove(me, a, b)
  assert.ok(await checkProof(proof, me, a, b))
  assert.ok(!(await checkProof(proof, me, { ...a, exchange: two.pk }, b)))
  assert.ok(!(await checkProof(proof, me, a, { ...b, exchange: two.ct })))
  assert.throws(() => one.a.start())
  assert.throws(() => one.a.finish(one.ct, []))
  assert.throws(() => new Handshake().respond('', []))
  assert.throws(() => two.b.stream.decode(one.a.stream.encode('new')[0]))
  for (const h of [one.a, one.b, two.a, two.b]) h.close()
})
test('PQ05 二进制分块跨越中文字符，双向分别换钥，4096 帧后仍互通，关闭清除流量密钥', () => {
  const { a, b } = connect()
  const value = '云☁️舟'.repeat(15000)
  const frames = a.stream.encode(value)
  assert.ok(frames.length > 2)
  for (const f of frames) assert.ok(f.byteLength <= frameLimit)
  assert.ok(frames.slice(0, -1).every((f) => b.stream.decode(f) === undefined))
  assert.equal(b.stream.decode(frames.at(-1)), value)
  const old = a.stream.tx.key
  const reply = b.stream.tx.key
  for (let i = frames.length; i < 4097; i++) {
    const raw = '收到 ' + i
    const [frame] = a.stream.encode(raw)
    assert.equal(b.stream.decode(frame), raw)
  }
  assert.ok(old.every((x) => !x))
  assert.ok(reply.some(Boolean))
  assert.notEqual(a.stream.tx.key, old)
  assert.equal(a.stream.decode(b.stream.encode('回程')[0]), '回程')
  const now = a.stream.tx.key
  a.close()
  b.close()
  assert.ok(now.every((x) => !x) && reply.every((x) => !x))
  assert.throws(() => a.stream.encode('结束'))
})
test('PQ06 次序、方向、重放、损坏或缺失的片段均不能交付，认证失败关闭本次流', () => {
  for (const kind of ['replay', 'missing', 'damaged', 'direction', 'header']) {
    const { a, b } = connect()
    const [one, two] = a.stream.encode('x'.repeat(fragmentSize + 100))
    const receiver = kind === 'direction' ? a.stream : b.stream
    if (kind === 'replay') assert.equal(receiver.decode(one), undefined)
    if (kind === 'damaged') one[one.length - 1] ^= 1
    if (kind === 'header') one[1] = 0
    assert.throws(() => receiver.decode(kind === 'missing' ? two : one))
    assert.throws(() => receiver.encode('end'))
    a.close()
    b.close()
  }
})
test('PQ07 一次性封装使用独立随机盐并核验话题，协商上下文错配不能交付', () => {
  const secret = crypto.getRandomValues(new Uint8Array(32))
  const plain = 'guest credentials'
  const one = sealOnce(secret, ['topic'], plain),
    two = sealOnce(secret, ['topic'], plain)
  assert.notEqual(one, two)
  assert.equal(openOnce(secret, ['topic'], one), plain)
  assert.throws(() => openOnce(secret, ['wrong'], one))
  secret.fill(0)
  const a = new Handshake(),
    b = new Handshake()
  a.finish(b.respond(a.start(), ['test1']), ['test2'])
  assert.throws(() => b.stream.decode(a.stream.encode(plain)[0]))
  a.close()
  b.close()
})
