import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  createIdentity,
  makeCard,
  checkCard,
  Chart,
  greet,
  prove,
  checkProof,
  parse,
  nonce,
  sign,
} from '../src/net/protocol.ts'
import { readSignal } from '../src/net/direct.ts'
import {
  checkedCache,
  validIndex,
  updateIndex,
  Transfer,
  publicAlbum,
  photoParts,
  picture,
} from '../src/net/postcards.ts'
import {
  Assembly,
  checkEdition,
  chunks,
  collect,
  project,
  publish,
  refreshCollections,
} from '../src/net/visit.ts'
import { fresh, place, pages } from '../src/state.ts'

import { Handshake } from '../src/net/secure.ts'
const examples = JSON.parse(
  await readFile(new URL('../docs/protocol-examples.json', import.meta.url), 'utf8'),
)
const alice = await createIdentity('alice')
const bob = await createIdentity('bob')

test('N05 双方签名绑定本次随机数，对方公钥和成员记录', async () => {
  const a = greet(alice),
    b = greet(bob)
  const caller = new Handshake(),
    guest = new Handshake()
  await assert.rejects(prove(alice, a, b))
  a.exchange = caller.start()
  b.exchange = guest.respond(a.exchange, ['test'])
  caller.finish(b.exchange, ['test'])
  caller.close()
  guest.close()
  const p = await prove(alice, a, b)
  assert.equal(await checkProof(p, alice, a, b), true)
  assert.equal(await checkProof(p, alice, a, { ...b, nonce: greet(bob).nonce }), false)
  assert.equal(await checkProof(p, bob, a, b), false)
  assert.equal(await checkProof({ ...p, worldId: 'else' }, alice, a, b), false)
  assert.equal(await checkProof({ ...p, extra: true }, alice, a, b), false)
  assert.throws(() => parse('{"key":1,"k\\u0065y":2}'))
  assert.doesNotThrow(() => parse('{"a":[{"ab":1},{"ab":2}],"c":"{hi}"}'))
  assert.equal(alice.secret.extractable, false)
})
test('协商文件绑定目标和协议，篡改或跨世界时在建连前拒绝', async () => {
  const m = {
    protocol: 'SkyOrigin/0.2',
    worldId: 'sky-lake-01',
    type: 'answer',
    key: alice.key,
    islandId: 'alice',
    ticket: nonce(),
    to: bob.key,
    services: [],
    sdp: 'v=0\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 22\r\na=candidate:1 1 udp 1 host.local 1234 typ host\r\n',
  }
  m.signature = await sign(alice, Object.values(m))
  assert.deepEqual(await readSignal(JSON.stringify(m), bob), m)
  for (const patch of [
    { to: alice.key },
    { worldId: 'other' },
    { protocol: '2' },
    { ticket: nonce() },
    { sdp: m.sdp + 'a=ice-lite\r\n' },
  ]) {
    await assert.rejects(readSignal(JSON.stringify({ ...m, ...patch }), bob))
  }
})
test('N04/N10 协议名片样例验签，待补证、改名、重放与同版冲突', async () => {
  const card = examples.find((x) => x.islandId === 'island-27')
  assert.ok(await checkCard(card, 'world-01'))
  assert.equal(await checkCard({ ...card, name: '云海岛' }, 'world-01'), false)
  const map = new Chart()
  const old = await makeCard(alice, '东方', 1)
  assert.equal(await map.accept(old), 'missing')
  assert.equal(map.cards.size, 0)
  await map.confirm(alice)
  assert.equal(map.cards.size, 1)
  assert.equal(await map.accept(old), 'duplicate')
  assert.equal(await map.accept(await makeCard(alice, '西方', 2)), 'accepted')
  assert.equal(await map.accept(old), 'stale')
  assert.equal(await map.accept({ ...old, name: '被改' }), 'invalid')
  assert.equal(await map.accept(await makeCard(alice, '南方', 2)), 'conflict')
  assert.equal(map.sample([], new Set(), 5).length, 0)
  assert.equal(map.cards.get('alice').name, '西方')
  assert.throws(() => map.register({ ...alice, key: bob.key }))
  await map.accept(await makeCard(alice, '北方', 3))
  assert.equal(map.conflicts.size, 0)
})
test('N07 首批 5 张、后续 3 张，过滤两端与已交换版本', async () => {
  const chart = new Chart()
  for (const m of [
    alice,
    bob,
    ...(await Promise.all(Array.from({ length: 10 }, (_, i) => createIdentity('id' + i)))),
  ]) {
    chart.register(m)
    await chart.accept(await makeCard(m, '云海', 1))
  }
  const seen = new Set()
  for (const n of [5, 3, 2, 0]) {
    const pool = chart.sample(['alice', 'bob'], seen, n === 5 ? 5 : 3)
    assert.equal(pool.length, n)
    assert.ok(pool.every((x) => x.islandId.startsWith('id')))
  }
  assert.equal(seen.size, 10)
})
test('L02–L05 公开副本无私藏，跨岛收藏、推荐、撤回、重载和来源验证', async () => {
  const a = fresh(),
    b = fresh()
  place(a, 'loft', 2)
  place(a, 'red', 1)
  place(a, 'red', 0, 1)
  a.notes.push(
    { id: 'private', title: '不外传', text: '秘籍', published: false },
    {
      id: 'article',
      loft: a.lofts[1].id,
      title: '烤麦',
      text: '麦'.repeat(4000),
      published: true,
      inspiration: 'private',
    },
  )
  a.blessing = '喜帖回信'
  a.log = ['私藏日志']
  const view = project(a)
  assert.doesNotMatch(JSON.stringify(view), /private|不外传|秘籍|喜帖|日志|stock|inspiration/)
  assert.deepEqual(view.decor, [
    [0, 'red'],
    [2, 'loft'],
  ])
  const ed = await publish(alice, view, 1)
  assert.equal(await checkEdition(ed, bob), false)
  assert.equal(await checkEdition({ ...ed, name: '他岛' }, alice), false)
  assert.equal(await checkEdition({ ...ed, lofts: [['home', '阁', 1]] }, alice), false)
  const parts = [...chunks(ed)]
  assert.ok(parts.length > 1)
  assert.throws(() => new Assembly().receive(parts[1]))
  const buffer = new Assembly()
  let next
  for (const p of parts) next = buffer.receive(p)
  assert.deepEqual(next, ed)
  assert.ok(await checkEdition(next, alice))
  assert.ok(collect(b, next, 'article', 'home'))
  assert.equal(collect(b, next, 'article', 'home'), false)
  assert.equal(pages(b, true).length, 0)
  b.notes[0].published = true
  b.notes[0].source.blurb = '好书'
  const seen = project(b)
  assert.equal(seen.recommendations[0][5], '好书')
  assert.doesNotMatch(JSON.stringify(seen), /烤麦/)
  b.notes.push({
    id: 'thought',
    title: '感悟',
    text: '亲自试过了',
    published: true,
    inspiration: b.notes[0].id,
  })
  a.notes[1].published = false
  assert.ok(refreshCollections(b, await publish(alice, project(a), 2)))
  assert.equal(refreshCollections(b, next), false)
  assert.equal(b.notes[0].text, '')
  assert.equal(project(b).recommendations.length, 0)
  assert.equal(project(b).books[0][2], '感悟')
})
test('F01/F03/F05 协议原图与撤回样例，拒绝私照、乱序和损坏内容', async () => {
  const [one, part, two] = examples.filter((x) => x.type === 'postcard/1')
  const member = { islandId: one.islandId, key: one.owner }
  for (const data of [one, two]) assert.ok(await validIndex(data, member, 'world-01'))
  const altered = structuredClone(one)
  altered.items[0][3] = '假配文'
  assert.equal(await validIndex(altered, member, 'world-01'), false)
  const transfer = () => new Transfer(one, one.cover)
  await assert.rejects(transfer().receive({ ...part, offset: 1 }))
  await assert.rejects(transfer().receive({ ...part, data: 'X' + part.data.slice(1) }))
  const url = await transfer().receive(part)
  const cache = updateIndex(undefined, one)
  cache.files[one.cover] = url
  assert.deepEqual(await checkedCache(cache, member, 'world-01'), cache)
  const corrupt = structuredClone(cache)
  corrupt.files[one.cover] = url.replace('UklG', 'WklG')
  corrupt.files.private = url
  assert.deepEqual((await checkedCache(corrupt, member, 'world-01')).files, {})
  assert.equal(await checkedCache(cache, member, 'other-world'), undefined)
  const cleared = updateIndex(cache, two)
  assert.deepEqual(cleared.files, {})
  assert.equal(updateIndex(cleared, one).index.cover, null)
  const album = await publicAlbum([{ published: false, cover: true, url, title: '私藏', note: '不上传' }])
  assert.equal(album.items.length, 0)
  assert.equal(album.files.size, 0)
  const req = { ...picture('island-38', 'get'), seq: 1, hash: one.cover }
  assert.deepEqual([...photoParts(one, album, req)], [])
  const valid = await publicAlbum([{ published: true, cover: true, url, title: '封面', note: '云海' }])
  assert.equal(valid.cover, one.cover)
  assert.equal([...photoParts(one, valid, req)][0].data, part.data)
  assert.equal([...photoParts(one, valid, { ...req, seq: 2 })].length, 0)
})
