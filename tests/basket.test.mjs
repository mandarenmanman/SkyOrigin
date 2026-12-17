import test from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity, head, encode, utf8 } from '../src/net/protocol.ts'
import { blocks, BlockReader, blockLimit } from '../src/net/blocks.ts'
import { extend, issue, numberOf } from '../src/jade/proof.ts'
import { manifest, idsFor, checkBasket, related } from '../src/shop/basket.ts'
import { checkChain, audit, setup, description, seal, tally } from '../src/shop/model.ts'

const host = await createIdentity('east')
const baker = await createIdentity(host.islandId)
const reader = await createIdentity('west')
const other = await createIdentity('north')
const stall = await setup(host, baker)
const stamps = await Promise.all(
  [1, 2, 3, 4, 5, 6, 7, 99].map(async (n) =>
    extend(await issue(baker, reader.key, description(n), n), reader, 'accept'),
  ),
)
const apply = (chains, actor, op, text = '') => Promise.all(chains.map((c) => extend(c, actor, op, text)))
const list = manifest(stamps)
const asks = await apply(stamps, reader, 'ask', list)

test('合领清单按印号排序，拒绝重复、冒用、拆分、替换数量和伪造交付', async () => {
  assert.equal(manifest([...stamps].reverse()), list)
  assert.ok(list.length <= 240)
  assert.throws(() => manifest(stamps.slice(0, 1)))
  assert.throws(() => manifest([...stamps, stamps[0]]))
  assert.throws(() => manifest([stamps[1], stamps[1]]))
  assert.throws(() => manifest([stamps[0], { ...stamps[1], issuer: other.key }]))
  checkBasket(asks)
  assert.throws(() => checkBasket(asks.slice(1)))
  assert.throws(() => checkBasket([asks[0]]))
  assert.throws(() => checkBasket([asks[0], ...asks.slice(0, 7)]))
  assert.throws(() => checkBasket([...asks.slice(0, 7), stamps[7]]))
  const changed = await apply(stamps, reader, 'ask', list.replace('=99', '=98'))
  assert.throws(() => checkBasket(changed))
  const fromOther = await extend(await extend(stamps[0], reader, 'pass', '', other.key), other, 'accept')
  const mixed = [await extend(fromOther, other, 'ask', list), ...asks.slice(1)]
  assert.throws(() => checkBasket(mixed))
  const rows = Object.fromEntries(asks.map((chain) => [numberOf(chain), { chain }]))
  for (const c of asks) assert.deepEqual(idsFor(c), Object.keys(rows).sort())
  assert.equal(related(asks[4], (id) => rows[id]).length, 8)
  delete rows[numberOf(asks[0])]
  assert.throws(() => related(asks[4], (id) => rows[id]))
})

test('T01/T05 整批交付和签收绑定同一清单，反复核账不重复扣货', async () => {
  let c = await apply(asks, baker, 'challenge')
  c = await apply(c, reader, 'request')
  c = await apply(c, baker, 'start')
  const wrong = await apply(c, baker, 'deliver', '换一份清单')
  assert.throws(() => checkBasket(wrong))
  const delivered = await apply(c, baker, 'deliver', list)
  checkBasket(delivered)
  const save = (chains) =>
    seal(
      {
        ...stall,
        stock: 20,
        keep: 20,
        received: 147,
        orders: Object.fromEntries(chains.map((chain) => [numberOf(chain), { chain }])),
      },
      baker,
    )
  const waiting = await save(delivered)
  await audit(waiting, host)
  assert.equal(tally(waiting).pending, 127)
  const received = await apply(delivered, reader, 'receipt')
  assert.throws(() => checkBasket([...received.slice(0, 7), delivered[7]]))
  await assert.rejects(audit(await save([...received.slice(0, 7), delivered[7]]), host))
  const done = await apply(received, baker, 'done')
  for (const chain of done) await checkChain(chain, stall.license)
  const final = await save(done)
  await audit(final, host)
  await audit(final, host)
  assert.equal(tally(final).pending, 0)
  assert.equal(tally(final).settled, 127)
  assert.equal(final.stock, waiting.stock)
})

test('书架与合领共用的分块先核对顺序、大小与重复字段，未收齐时不交给业务层', async () => {
  const requests = await apply(await apply(asks, baker, 'challenge'), reader, 'request')
  const delivery = { ...head('shop/1'), license: stall.license, chains: requests }
  const parts = [...blocks(delivery, 'too big')]
  assert.ok(parts.length > 1)
  const decoder = new BlockReader()
  for (const part of parts.slice(0, -1)) assert.equal(decoder.receive(part), undefined)
  assert.deepEqual(decoder.receive(parts.at(-1)), delivery)
  assert.throws(() => new BlockReader().receive(parts[1]))
  const repeat = new BlockReader()
  repeat.receive(parts[0])
  assert.throws(() => repeat.receive(parts[0]))
  assert.throws(() => new BlockReader().receive({ ...parts[0], size: blockLimit + 1 }))
  const bytes = utf8.encode('{"chains":[],"chains":[1]}')
  assert.throws(() => new BlockReader().receive({ size: bytes.length, offset: 0, data: encode(bytes) }))
  assert.throws(() => [...blocks({ data: 'a'.repeat(blockLimit) }, 'too big')])
})
