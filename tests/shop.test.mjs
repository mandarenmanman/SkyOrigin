import test from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity } from '../src/net/protocol.ts'
import { audit, seal, setup, tally, description, checkLicense } from '../src/shop/model.ts'
import { extend, issue, numberOf } from '../src/jade/proof.ts'

const host = await createIdentity('apricot')
const baker = await createIdentity(host.islandId)
const visitor = await createIdentity('pines')
const other = await createIdentity('cloud')
const initial = await setup(host, baker)
const ready = await seal({ ...initial, stock: 10, received: 10, keep: 2, open: true }, baker)
const promise = await issue(baker, visitor.key, description(6), 6)
const add = async (c) => seal({ ...ready, orders: { [numberOf(c)]: { chain: c } } }, baker)

test('面包铺双签只给本岛居民，不能冒充岛主、替换身份或修改库存', async () => {
  assert.ok(await checkLicense(initial.license, host))
  for (const l of [
    { owner: other.key },
    { island: 'different' },
    { worldId: 'different' },
    { baker: other.key },
    { grant: initial.license.accepted },
    { access: 'island' },
  ])
    assert.ok(!(await checkLicense({ ...initial.license, ...l }, host)))
  await assert.rejects(setup(host, host))
  await assert.rejects(setup(host, visitor))
  await audit(ready, host)
  await assert.rejects(audit({ ...ready, stock: 15, received: 15 }, host))
  await assert.rejects(audit({ ...ready, rev: ready.rev - 1 }, host))
  await assert.rejects(audit({ ...ready, open: false }, host))
  await assert.rejects(seal(ready, host))
})
test('T06/T07 店铺只认居民承诺，不能拿留粮发印，歇业不清除既有预留', async () => {
  const reserved = await add(promise)
  await audit(reserved, host)
  assert.deepEqual(tally(reserved), {
    reserved: 6,
    free: 2,
    delivered: 0,
    pending: 0,
    settled: 0,
    disputed: 0,
  })
  assert.deepEqual(tally(await seal({ ...reserved, open: false }, baker)), tally(reserved))
  await assert.rejects(seal({ ...reserved, keep: 5 }, baker))
  await assert.rejects(seal({ ...reserved, stock: 7, returned: 3 }, baker))
  await assert.rejects(add(await issue(baker, visitor.key, description(9), 9)))
  await assert.rejects(audit(await add(await issue(host, visitor.key, description(1), 1)), host))
  await assert.rejects(audit(await add(await issue(baker, visitor.key, '私下另作承诺', 1)), host))
})
test('T05/T12 出示转赠记录、确认持有人、待签收、争议和最终回执只扣一次', async () => {
  let chain = promise
  const step = async (person, op, text = '', target = '') => {
    chain = await extend(chain, person, op, text, target)
  }
  await step(visitor, 'accept')
  await step(visitor, 'pass', '', other.key)
  await step(other, 'accept')
  await assert.rejects(extend(chain, visitor, 'ask', '旧持有人再领一次'))
  await step(other, 'ask', '领取')
  await step(baker, 'challenge')
  await step(other, 'request')
  await step(baker, 'start')
  const before = await add(chain)
  assert.equal(tally(before).reserved, 6)
  await step(baker, 'deliver', '已交付六个')
  const record = () => seal({ ...before, stock: 4, orders: { [numberOf(chain)]: { chain } } }, baker)
  const after = await record()
  await audit(after, host)
  assert.deepEqual(tally(after), { reserved: 0, free: 2, delivered: 6, pending: 6, settled: 0, disputed: 0 })
  await assert.rejects(extend(chain, baker, 'receipt'))
  await step(other, 'dispute', '需要核对数量')
  assert.equal(tally(await record()).disputed, 1)
  await assert.rejects(extend(chain, baker, 'deliver', '再领六个'))
  await step(baker, 'correct', '一共六个')
  await step(other, 'receipt')
  await step(baker, 'done')
  const result = await record()
  await audit(result, host)
  assert.deepEqual(tally(result), { reserved: 0, free: 2, delivered: 6, pending: 0, settled: 6, disputed: 0 })
  assert.equal(result.stock, after.stock)
})
