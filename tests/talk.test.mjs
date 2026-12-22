import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createIdentity, nonce } from '../src/net/protocol.ts'
import { letter, checkLetter } from '../src/talk/message.ts'
import { Chats, member } from '../src/talk/chats.ts'

const accounts = await Promise.all(['a', 'b', 'c', 'd'].map(createIdentity))
function harness() {
  const pending = [],
    sent = []
  const clients = accounts.map((me) => {
    const actor = { me, peers: new Map() }
    actor.chats = new Chats(
      me,
      actor.peers,
      async (data) => {
        actor.data = structuredClone(data)
      },
      () => {},
    )
    return actor
  })
  function connect(a, b, features = ['chat/1', 'group/1']) {
    const x = nonce(),
      y = nonce()
    for (const [from, to, binding] of [
      [a, b, [x, y]],
      [b, a, [y, x]],
    ]) {
      const peer = {
        other: to.me,
        link: {
          binding,
          active: true,
          features,
          send(m) {
            assert.ok(features.includes(m.type))
            const envelope = { from, to, m: structuredClone(m) }
            sent.push(envelope)
            pending.push(envelope)
            return true
          },
        },
      }
      from.peers.set(to, peer)
      from.chats.connected(peer)
    }
  }
  function disconnect(a, b) {
    for (const [from, to] of [
      [a, b],
      [b, a],
    ]) {
      const peer = from.peers.get(to)
      peer.link.active = false
      from.chats.disconnect(peer)
      from.peers.delete(to)
    }
  }
  async function flush() {
    let left = 200
    while (pending.length) {
      if (--left < 0) throw new Error('forwarding loop')
      const { from, to, m } = pending.shift()
      const p = to.peers.get(from)
      if (p) await to.chats.receive(p, m)
    }
  }
  async function invite(a, b, room, yes = true) {
    await a.chats.invite(a.peers.get(b), room)
    await flush()
    const [id] = b.chats.inbox.keys()
    assert.ok(id)
    await b.chats.respond(id, yes)
    await flush()
  }
  return { clients, connect, disconnect, flush, invite, sent }
}
test('公开协议三份聊天样例验签，私聊绑定双向随机数，拒绝改字', async () => {
  const examples = JSON.parse(
    await readFile(new URL('../docs/protocol-examples.json', import.meta.url), 'utf8'),
  )
  const session = ['lAoRce4C_Dg8PagOZ2g97w', 'vL8W3zV1O_7QtMnhwkaqJg']
  assert.equal(examples.filter((x) => ['chat/1', 'group/1'].includes(x.type)).length, 3)
  for (const m of examples.filter((x) => ['chat/1', 'group/1'].includes(x.type))) {
    assert.ok(await checkLetter(m, session, 'world-01'))
    assert.equal(await checkLetter({ ...m, id: nonce() }, session, 'world-01'), false)
    if (m.type === 'chat/1') assert.equal(await checkLetter(m, [nonce(), nonce()], 'world-01'), false)
  }
})
test('C01 C02 私聊需同意，重放、转投、重连和无共同功能时无法收到正文', async () => {
  const {
    clients: [a, b, c],
    connect,
    disconnect,
    flush,
    invite,
    sent,
  } = harness()
  connect(a, b)
  connect(a, c, [])
  await assert.rejects(a.chats.invite(a.peers.get(c)))
  await invite(a, b, undefined, false)
  await assert.rejects(a.chats.dm(b.me.key, '不可发送'))
  await invite(a, b)
  await a.chats.dm(b.me.key, '春日好')
  await flush()
  const { m } = sent.at(-1)
  await b.chats.receive(b.peers.get(a), m)
  await b.chats.receive(b.peers.get(a), { ...m, id: nonce(), body: '被篡改' })
  await c.chats.receive(c.peers.get(a), m)
  assert.equal(b.chats.dms.get(a.me.key).lines.length, 1)
  assert.equal(c.chats.dms.size, 0)
  disconnect(a, b)
  connect(a, b)
  await b.chats.receive(b.peers.get(a), m)
  assert.equal(b.chats.dms.size, 0)
  await invite(a, b)
  await a.chats.dm(b.me.key, '', true)
  await flush()
  assert.equal(b.chats.dms.size, 0)
})
test('C03–C06 群主离线、链式和环形转发去重，重连不补历史，私聊不经群友', async () => {
  const {
    clients: [a, b, c, d],
    connect,
    disconnect,
    flush,
    invite,
    sent,
  } = harness()
  const room = await a.chats.create('茶香饭友会')
  for (const x of [b, c, d]) {
    connect(a, x)
    await invite(a, x, room)
  }
  for (const x of [b, c, d]) disconnect(a, x)
  connect(b, c)
  connect(c, d)
  await flush()
  await b.chats.speak(room, '茶香饭出锅了')
  await flush()
  const original = sent.at(-1).m
  assert.equal(d.chats.texts.get(room)[0].from, b.me.key)
  await assert.rejects(b.chats.dm(d.me.key, '绕过直连'))
  await d.chats.receive(d.peers.get(c), original)
  await d.chats.receive(d.peers.get(c), { ...original, body: [original.body[0], '改了'] })
  assert.equal(d.chats.texts.get(room).length, 1)
  assert.doesNotMatch(JSON.stringify(d.data), /茶香饭出锅了/)
  connect(b, d)
  await flush()
  await d.chats.speak(room, '明天见')
  await flush()
  for (const x of [b, c, d]) assert.equal(x.chats.texts.get(room).length, 2)
  connect(a, b)
  await flush()
  assert.equal(a.chats.texts.size, 0)
  await a.chats.speak(room, '我回来了')
  await flush()
  assert.equal(d.chats.texts.get(room).length, 3)
  disconnect(a, b)
  disconnect(b, c)
  disconnect(b, d)
  await assert.rejects(b.chats.speak(room, '不在群友身边'))
})
test('C07–C09 撤权、重新加入、管理权限与终止记录', async () => {
  const {
    clients: [a, b, c],
    connect,
    flush,
    invite,
    sent,
  } = harness()
  const room = await a.chats.create('群')
  connect(a, b)
  connect(a, c)
  await invite(a, b, room)
  await invite(a, c, room)
  connect(b, c)
  await flush()
  const previous = structuredClone(b.chats.groups.get(room).state)
  await assert.rejects(b.chats.manage(room, 'rename', '篡改'))
  await assert.rejects(b.chats.manage(room, 'end'))
  await a.chats.manage(room, 'remove', b.me.key)
  await flush()
  assert.equal(member(c.chats.groups.get(room), b.me.key), false)
  await b.chats.receive(b.peers.get(a), previous)
  await assert.rejects(b.chats.speak(room, '不应送达'))
  await invite(a, b, room)
  assert.equal(b.chats.active(b.chats.groups.get(room)), true)
  await b.chats.manage(room, 'leave')
  await flush()
  const leave = sent.findLast((x) => x.m.op === 'leave').m
  await invite(a, b, room)
  await c.chats.receive(c.peers.get(b), leave)
  assert.ok(member(c.chats.groups.get(room), b.me.key))
  await a.chats.manage(room, 'rename', '新群名')
  await flush()
  const state = b.chats.groups.get(room).state
  assert.equal(state.body[0], '新群名')
  const conflict = await letter(a.me, room, 'state', ['同版异名', state.body[1]], state.rev)
  await b.chats.receive(b.peers.get(a), conflict)
  assert.ok(b.chats.groups.get(room).conflict)
  await a.chats.manage(room, 'rename', '恢复')
  await flush()
  assert.ok(b.chats.active(b.chats.groups.get(room)))
  await a.chats.manage(room, 'end')
  await flush()
  await b.chats.receive(b.peers.get(a), state)
  assert.ok(b.chats.groups.get(room).end)
  const copy = new Chats(
    b.me,
    b.peers,
    async () => {},
    () => {},
  )
  await copy.restore(b.data)
  assert.ok(copy.groups.get(room).end)
})
