import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity, head, nonce } from '../src/net/protocol.ts'
import { fresh, restore } from '../src/state.ts'
import { project } from '../src/net/visit.ts'
import { Exchange } from '../src/trade/exchange.ts'
import {
  issue,
  decide,
  seal,
  checkDeal,
  stage,
  lane,
  parties,
  permittedHop,
  terms,
} from '../src/trade/model.ts'
import { Breakwater } from '../src/port/content.ts'

async function fleet() {
  const ids = await Promise.all(['vendor', 'buyer', 'keeper', 'other'].map(createIdentity))
  const members = ids.map(({ islandId, key }) => ({ islandId, key }))
  const ports = ids.map((me) => {
    const h = {
      me,
      flood: new Breakwater(),
      chart: { members: new Map(members.map((m) => [m.islandId, m])) },
      shop: { watching: false },
      mode: 'open',
      logbook: { blocked: new Set() },
      links: new Map(),
      byKey(k) {
        return this.links.get(k)
      },
    }
    const s = { ...fresh(), id: me.islandId }
    const port = { h, s, writes: 0, ok: true, notices: [], snapshot: JSON.stringify(s) }
    port.boot = () => {
      port.t = new Exchange(
        h,
        port.s,
        () => {
          if (!port.ok) return false
          port.snapshot = JSON.stringify(port.s)
          port.writes++
          return true
        },
        (m) => port.notices.push(m),
      )
    }
    port.boot()
    return port
  })
  const mail = []
  const saved = []
  function connect(i, j) {
    for (const [x, y] of [
      [i, j],
      [j, i],
    ]) {
      const a = ports[x],
        b = ports[y]
      const p = {
        other: members[y],
        link: {
          active: true,
          features: ['freight/1'],
          send(m) {
            const item = { x, y, m: structuredClone(m) }
            mail.push(item)
            saved.push(item)
            return true
          },
        },
      }
      a.h.links.set(b.h.me.key, p)
      a.t.connected(p)
    }
  }
  function away(i) {
    for (const p of ports) {
      const peer = p.h.links.get(members[i].key)
      if (peer) peer.link.active = false
      p.h.links.delete(members[i].key)
    }
    for (const peer of ports[i].h.links.values()) peer.link.active = false
    ports[i].h.links.clear()
    mail.length = 0
  }
  async function dump() {
    for (let i = 0; mail.length && i < 100; i++) {
      const { x, y, m } = mail.shift()
      const dest = ports[y]
      const p = dest.h.byKey(members[x].key)
      if (p) await dest.t.serialize(() => dest.t.receive(p, m))
    }
    assert.equal(mail.length, 0, 'no receipt loop')
  }
  async function reboot(i) {
    away(i)
    const p = ports[i]
    p.s = restore(p.snapshot)
    p.boot()
    await p.t.audit()
    assert.equal(p.t.error, false)
  }
  const line = { buyer: members[1], keeper: null, give: 'wood', count: 2, want: 'wheat', price: 1, lots: 2 }
  return { ids, members, ports, connect, away, dump, reboot, saved, mail, line }
}
test('商船 · 三方身份、货量、定价和回执逐一核对，签名只覆盖这一世界和货单', async () => {
  const {
    line,
    ids: [a, b, k],
    members,
  } = await fleet()
  line.keeper = members[2]
  const d = await issue(a, line),
    r = await decide(b, d, 1),
    z = await seal(a, r)
  for (const item of [d, r, z]) assert.equal(await checkDeal(item), true)
  assert.equal(parties(d.bill).length, 3)
  assert.equal(permittedHop(d.bill, 0, k.key, b.key), true)
  assert.equal(permittedHop(d.bill, 1, k.key, b.key), false)
  assert.equal(permittedHop(d.bill, 1, b.key, a.key), true)
  assert.equal(terms({ ...line, lots: 0 }), false)
  assert.equal(terms({ ...line, want: '__proto__' }), false)
  assert.equal(terms({ ...line, price: 9 }), false)
  for (const [name, value] of Object.entries({
    worldId: 'fake',
    id: nonce(),
    price: 2,
    give: 'bread',
    keeper: null,
    lots: 3,
    other: 'extra',
    buyer: members[3],
  })) {
    const f = structuredClone(z)
    f.bill[name] = value
    assert.equal(await checkDeal(f), false, name)
  }
  for (const f of [
    { ...r, taken: 2 },
    { ...z, decision: '' },
    { ...r, receipt: d.bill.signature },
    { ...d, foo: 1 },
  ])
    assert.equal(await checkDeal(f), false)
  await assert.rejects(decide(k, d, 1))
  await assert.rejects(seal(k, r))
  await assert.rejects(decide(b, d, 3))
})
test('发货、部分签收、回程与双方重启，重复帧不再入账，出航不公开库存或报价', async () => {
  const f = await fleet(),
    [a, b] = f.ports
  f.connect(0, 1)
  const line = a.t.add(f.line)
  const initial = project(a.s)
  const sig = await a.t.dispatch(line)
  assert.equal(a.s.stock.wood, 8)
  assert.deepEqual(project(a.s), initial)
  await f.dump()
  assert.equal(b.s.stock.wood, 12)
  await b.t.buy(sig, 1)
  assert.deepEqual([b.s.stock.wood, b.s.stock.wheat], [14, 5])
  await assert.rejects(b.t.buy(sig, 1))
  await f.reboot(1)
  f.connect(0, 1)
  await f.dump()
  assert.deepEqual([a.s.stock.wood, a.s.stock.wheat], [10, 7])
  assert.deepEqual([b.s.stock.wood, b.s.stock.wheat], [14, 5])
  for (const p of [a, b]) assert.equal(stage(p.t.entry(sig).deal), 2)
  const before = f.ports.map((p) => structuredClone(p.s.stock))
  await f.reboot(0)
  await f.reboot(1)
  f.connect(0, 1)
  f.mail.push(...f.saved.slice().reverse())
  await f.dump()
  assert.deepEqual(
    f.ports.map((p) => p.s.stock),
    before,
  )
  a.t.remove(line)
  assert.ok(a.t.entry(sig))
})
test('离岛货栈 · 买卖双方从未同时在线，持单人重新打开后仍可交付，自己零库存变化', async () => {
  const f = await fleet(),
    [a, b, k] = f.ports
  f.connect(0, 2)
  const line = a.t.add({ ...f.line, keeper: f.members[2] })
  const sig = await a.t.dispatch(line)
  await f.dump()
  const old = { ...k.s.stock }
  assert.equal(k.t.entry(sig).carrying, false)
  await f.reboot(0)
  await f.reboot(2)
  f.connect(1, 2)
  await f.dump()
  assert.equal(b.t.entry(sig), undefined)
  k.t.acceptCarry(sig)
  await f.dump()
  await b.t.buy(sig, 2)
  await f.dump()
  assert.equal(stage(k.t.entry(sig).deal), 1)
  await f.reboot(1)
  await f.reboot(2)
  f.connect(0, 2)
  await f.dump()
  assert.equal(stage(a.t.entry(sig).deal), 2)
  f.away(0)
  f.connect(1, 2)
  await f.dump()
  assert.equal(stage(b.t.entry(sig).deal), 2)
  assert.deepEqual(k.s.stock, old)
  assert.deepEqual([a.s.stock.wood, a.s.stock.wheat, b.s.stock.wood, b.s.stock.wheat], [8, 8, 16, 4])
})
test('写入失败回滚、拒收全退、余额不足、身份不符和封港不会擅自划拨', async () => {
  const f = await fleet(),
    [a, b, k] = f.ports
  f.connect(0, 1)
  f.connect(0, 2)
  const id = a.t.add(f.line)
  a.ok = false
  await assert.rejects(a.t.dispatch(id))
  assert.equal(a.s.stock.wood, 12)
  assert.equal(f.mail.length, 0)
  a.ok = true
  const sig = await a.t.dispatch(id)
  const order = f.mail[0].m
  await k.t.receive(k.h.byKey(a.h.me.key), order)
  assert.equal(k.t.book.orders.length, 0)
  await f.dump()
  b.ok = false
  await assert.rejects(b.t.buy(sig, 1))
  assert.equal(b.s.stock.wheat, 6)
  assert.equal(stage(b.t.entry(sig).deal), 0)
  b.ok = true
  b.s.stock.wheat = 0
  await assert.rejects(b.t.buy(sig, 1))
  await b.t.buy(sig, 0)
  await f.dump()
  assert.equal(a.s.stock.wood, 12)
  assert.equal(b.s.stock.wood, 12)
  a.s.duty = { pending: {} }
  await assert.rejects(a.t.dispatch(id))
  assert.equal(a.s.stock.wood, 12)
  delete a.s.duty
  a.h.logbook.blocked.add(b.h.me.key)
  await assert.rejects(a.t.dispatch(id))
})
test('栈桥扩建有库存成本、载量和航线条数上限，损坏账本不会自动重发', async () => {
  const f = await fleet(),
    [a] = f.ports
  assert.equal(a.t.capacity.capacity, 4)
  assert.throws(() => a.t.add({ ...f.line, count: 4 }))
  a.t.build(1)
  assert.deepEqual([a.s.stock.wood, a.s.stock.wheat], [8, 4])
  assert.equal(a.t.capacity.capacity, 8)
  const line = a.t.add({ ...f.line, count: 4 })
  assert.throws(() => a.t.build(1))
  assert.throws(() => a.t.add({ ...f.line, count: 4 }))
  f.connect(0, 1)
  const sig = await a.t.dispatch(line)
  a.t.entry(sig).deal.bill.price = 2
  await a.t.audit()
  assert.equal(a.t.error, true)
  assert.throws(() => a.t.build(2))
  const n = f.mail.length
  a.t.resend(sig)
  assert.equal(f.mail.length, n)
})
