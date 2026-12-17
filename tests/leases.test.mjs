import test from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity, sign } from '../src/net/protocol.ts'
import { leaseFor, checkLease, canServe } from '../src/net/copies.ts'

const [writer, keeper, reader, stranger] = await Promise.all(['a', 'b', 'c', 'd'].map(createIdentity))
const edition = await sign(writer, ['book'])
const album = await sign(writer, ['gallery'])
test('L08 仅书架托付不能被加上照片权限，错误的读者、代管人和版本都不能借阅', async () => {
  const lease = await leaseFor(writer, keeper.key, reader.key, edition, 1)
  const held = { lease, view: { signature: edition } }
  assert.ok(await checkLease(lease, writer, writer.key, keeper.key))
  assert.ok(await checkLease(lease, writer, keeper.key, reader.key))
  assert.equal(await checkLease({ ...lease, album }, writer, keeper.key, reader.key), false)
  assert.equal(await checkLease(lease, writer, keeper.key, stranger.key), false)
  assert.equal(await checkLease(lease, writer, stranger.key, reader.key), false)
  assert.ok(canServe(held, reader.key, lease.signature))
  assert.equal(canServe(held, stranger.key, lease.signature), false)
  assert.equal(canServe(held, reader.key, album), false)
  assert.equal(canServe({ ...held, view: { signature: album } }, reader.key, lease.signature), false)
})
test('F04 附图托付须同时绑定书架、相册和双方身份，撤销不能被改成新授权', async () => {
  const lease = await leaseFor(writer, keeper.key, reader.key, edition, 2, album)
  const valid = (m) => checkLease(m, writer, keeper.key, reader.key)
  assert.ok(await valid(lease))
  const { album: removed, ...bare } = lease
  assert.equal(removed, album)
  assert.equal(await valid(bare), false)
  for (const edit of [
    { album: edition },
    { reader: stranger.key },
    { keeper: stranger.key },
    { edition: '' },
    { seq: 3 },
    { album: '' },
  ]) {
    assert.equal(await valid({ ...lease, ...edit }), false)
  }
  const revoked = await leaseFor(writer, keeper.key, reader.key, '', 3)
  assert.ok(await valid(revoked))
  assert.ok(await checkLease(revoked, writer, writer.key, reader.key))
  assert.equal(await valid({ ...revoked, edition, album }), false)
})
