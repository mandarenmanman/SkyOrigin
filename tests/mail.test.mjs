import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createIdentity, head, nonce } from '../src/net/protocol.ts'
import { Postbox, checkNote } from '../src/port/post.ts'

async function network() {
  const [a, b, c] = await Promise.all(['home', 'guest', 'stranger'].map(createIdentity))
  for (const self of [a, b, c]) {
    self.allow = true
    self.space = true
    self.ch = new Map()
    self.out = []
    self.ban = new Set()
    self.boot = async () => {
      self.post = new Postbox(
        self,
        (k) => !self.ban.has(k),
        () => self.allow,
        (k) => self.ch.get(k),
        () => {},
        async (data) => {
          if (!self.space) throw Error('full')
          self.snapshot = structuredClone(data)
        },
      )
      await self.post.restore(self.snapshot)
    }
    await self.boot()
  }
  const connect = (x, y) => {
    for (const [p, q] of [
      [x, y],
      [y, x],
    ]) {
      const peer = {
        other: q,
        link: {
          active: true,
          features: ['mail/1'],
          send: (m) => {
            p.out.push(structuredClone(m))
            return true
          },
        },
      }
      p.ch.set(q.key, peer)
      p.post.connected(peer)
    }
  }
  return { a, b, c, connect }
}
const deliver = (src, dst, m = src.out.shift()) => dst.post.receive(dst.ch.get(src.key), m)
const operations = (p) => p.out.map((m) => m.op)

test('When the recipient declines, the only outgoing packet is an opaque offer', async () => {
  const { a, b, connect } = await network()
  b.allow = false
  const ref = await a.post.send(b.key, '保密的留言')
  assert.deepEqual(operations(a), [])
  await a.boot()
  connect(a, b)
  assert.deepEqual(operations(a), ['offer'])
  assert.deepEqual(Object.keys(a.out[0]).sort(), ['id', 'op', 'protocol', 'type', 'worldId'])
  await deliver(a, b)
  assert.deepEqual(operations(b), ['declined'])
  await deliver(b, a)
  assert.equal(a.post.entries[0].status, 'declined')
  assert.equal(a.post.entries[0].ref, ref)
  assert.equal(b.post.unread, 0)
  connect(a, b)
  assert.deepEqual(operations(a), [])
})

test('Send after a crash, no acknowledgment before durable storage, duplicate after deletion never revives a letter', async () => {
  const { a, b, connect } = await network()
  await a.post.send(b.key, '海风到港')
  connect(a, b)
  await deliver(a, b)
  await deliver(b, a)
  const note = a.out[0]
  assert.equal(note.op, 'note')
  b.space = false
  await assert.rejects(deliver(a, b), /full/)
  assert.deepEqual(operations(b), [])
  assert.equal(b.post.unread, 0)
  b.space = true
  await deliver(a, b, note)
  assert.equal(b.post.unread, 1)
  assert.deepEqual(operations(b), ['stored'])
  b.out.length = 0 // simulate loss of the acknowledgment
  await a.boot()
  await b.boot()
  const ref = b.post.entries[0].ref
  await b.post.read(ref)
  assert.equal(b.post.unread, 0)
  await b.post.remove(ref)
  await b.boot()
  connect(a, b)
  await deliver(a, b)
  assert.deepEqual(operations(b), ['stored'])
  await deliver(b, a)
  assert.equal(a.post.queued, 0)
  assert.equal(a.post.entries[0].status, 'stored')
  await deliver(a, b, note)
  assert.equal(b.post.entries.length, 0)
})

test('A different peer cannot authorize, acknowledge or inject an addressed message', async () => {
  const { a, b, c, connect } = await network()
  connect(a, b)
  connect(a, c)
  connect(b, c)
  await a.post.send(b.key, '这封信给乙')
  const offer = a.out.shift()
  await deliver(c, a, { ...offer, op: 'ready' })
  await deliver(c, a, { ...offer, op: 'stored' })
  assert.deepEqual(operations(a), [])
  assert.equal(a.post.queued, 1)
  await deliver(a, b, offer)
  await deliver(b, a)
  const note = a.out.shift()
  assert.equal(await checkNote(note, a.key, b.key), true)
  for (const bad of [
    { ...note, worldId: 'another' },
    { ...note, text: '另写' },
    { ...note, to: c.key },
    { ...note, extra: 1 },
  ]) {
    await deliver(a, b, bad)
  }
  await deliver(c, b, note)
  await deliver(a, c, note)
  assert.equal(b.post.unread + c.post.unread, 0)
  await deliver(a, b, note)
  await b.post.forget(a.key)
  b.ban.add(a.key)
  await deliver(a, b, note)
  assert.equal(b.post.entries.length, 0)
})

test('Pending queue cannot be overfilled by concurrent clicks and a failed send never leaves the device', async () => {
  const { a, b, connect } = await network()
  connect(a, b)
  a.space = false
  await assert.rejects(a.post.send(b.key, '无法持久保存'), /full/)
  assert.equal(a.out.length, 0)
  a.space = true
  for (const bad of ['', '  ', '\u202E隐藏', '长'.repeat(301)]) await assert.rejects(a.post.send(b.key, bad))
  const results = await Promise.allSettled(
    Array.from({ length: 7 }, (_, n) => a.post.send(b.key, '留言 ' + n)),
  )
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 4)
  await deliver(b, a, { ...head('mail/1'), id: nonce(), op: 'stored' })
  assert.equal(a.post.queued, 4)
  assert.equal(a.out.length, 4)
  await a.post.forget(b.key)
  await a.boot()
  assert.equal(a.post.queued, 0)
})
