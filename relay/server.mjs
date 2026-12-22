import { createServer } from 'node:https'
import { Handshake } from '../src/net/secure.ts'
import { WebSocket, WebSocketServer } from 'ws'
import { safeId } from '../src/ids.ts'
import { exact, nonce, parse, sized, verify, sign } from '../src/net/protocol.ts'
import { greeting, loginFields, validKnock, validReply, limit } from '../src/relay/wire.ts'

// A signaling endpoint has no game channel, persistent roster or message history.
export function createRelay({
  key,
  tls,
  worlds,
  accounts,
  capacity = 32,
  maxCalls = 8,
  ttl = 1800,
  bytesPerSecond = 131072,
  path = '/relay',
  clock = () => Math.floor(Date.now() / 1000),
}) {
  const allowed = (list, test) =>
    list === 'any' || (Array.isArray(list) && list.length > 0 && list.every(test))
  const within = (n, min, max) => Number.isInteger(n) && n >= min && n <= max
  if (
    !sized(key?.key, 32) ||
    key?.secret?.algorithm?.name !== 'Ed25519' ||
    !key?.box?.wrapped ||
    !tls?.cert ||
    !tls?.key ||
    !allowed(worlds, safeId) ||
    !allowed(accounts, (k) => sized(k, 32)) ||
    !within(capacity, 1, 512) ||
    !within(maxCalls, 1, 256) ||
    !within(ttl, 5, 3600) ||
    !within(bytesPerSecond, 1024, 64 * 1024 * 1024) ||
    !/^\/[\w.~/\-]*$/.test(path)
  )
    throw new Error('请核对节点密钥、证书、访问范围与服务额度。')
  const id = key.key
  const server = createServer({ ...tls, minVersion: 'TLSv1.2' }, (_, res) => {
    res.writeHead(404)
    res.end()
  })
  server.headersTimeout = 8000
  server.requestTimeout = 10000
  const sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: limit,
    clientTracking: false,
  })
  const peers = new Set(),
    registrations = new Map(),
    calls = new Map(),
    used = new Map()
  const counts = {
    accepted: 0,
    full: 0,
    denied: 0,
    registrations: 0,
    requests: 0,
    offers: 0,
    answers: 0,
    declines: 0,
    invalid: 0,
  }
  let stopping = false
  const address = (world, island, owner) => [world, island, owner].join(':')
  server.on('upgrade', (req, socket, head) => {
    if (stopping || req.url !== path || req.method !== 'GET' || peers.size >= capacity) {
      counts.full++
      socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    sockets.handleUpgrade(req, socket, head, (ws) => sockets.emit('connection', ws))
  })
  const permit = (list, value) => list === 'any' || list.includes(value)
  function charge(p, n) {
    const t = performance.now()
    p.bytes = Math.min(limit * 2, p.bytes + ((t - p.last) * bytesPerSecond) / 1000)
    p.last = t
    p.bytes -= n
    return p.bytes >= 0
  }
  function send(p, m) {
    if (!peers.has(p) || p.ws.readyState !== WebSocket.OPEN) return false
    const raw = JSON.stringify(m),
      n = Buffer.byteLength(raw)
    if (n > limit || p.ws.bufferedAmount > 2 * limit || !charge(p, n)) {
      p.ws.close(1013, 'busy')
      return false
    }
    try {
      if (p.exchange.stream) {
        for (const frame of p.exchange.stream.encode(raw)) p.ws.send(frame)
      } else p.ws.send(raw)
      return true
    } catch {
      p.ws.close(1008, 'invalid')
      return false
    }
  }
  function end(c, why, except) {
    if (!calls.delete(c.k.call)) return
    for (const peer of [c.host, c.visitor]) {
      if (peer.call === c) peer.call = undefined
      if (why && except !== peer) send(peer, { op: 'failed', call: c.k.call, why })
    }
  }
  function unlisten(p) {
    if (p.address && registrations.get(p.address) === p) registrations.delete(p.address)
    p.until = 0
    if (p.call?.host === p) end(p.call, 'offline')
  }
  function drop(p) {
    if (!peers.delete(p)) return
    p.exchange.close()
    unlisten(p)
    if (p.call) end(p.call, 'offline', p)
  }
  function reject(p, why = 'invalid') {
    if (why === 'invalid') counts.invalid++
    if (why === 'denied') counts.denied++
    send(p, { op: 'error', why })
    drop(p)
    p.ws.close(1008, why)
  }
  async function handle(p, m) {
    const now = clock()
    if (p.phase === 'probe') {
      if (!exact(m, 'op client') || m.op !== 'probe' || !sized(m.client, 16)) return reject(p)
      p.client = m.client
      p.salt = nonce()
      p.phase = 'establish'
      const hello = (p.hello = {
        op: 'node',
        client: p.client,
        salt: p.salt,
        id,
        capability: 'signal',
        ttl,
        capacity,
        exchange: p.exchange.start(),
      })
      const signature = await sign(key, greeting(hello))
      send(p, { ...hello, signature })
      return
    }
    if (p.phase === 'establish') {
      if (!exact(m, 'op cipher') || m.op !== 'establish') return reject(p)
      p.exchange.finish(m.cipher, greeting(p.hello), limit + 64)
      p.cipher = m.cipher
      p.phase = 'login'
      return
    }
    if (p.phase === 'login') {
      if (
        !exact(m, 'op world islandId key signature') ||
        m.op !== 'login' ||
        !safeId(m.world) ||
        !safeId(m.islandId) ||
        !permit(worlds, m.world) ||
        !permit(accounts, m.key) ||
        !(await verify(
          m.key,
          loginFields(id, p.client, p.salt, m.world, m, p.hello.exchange, p.cipher),
          m.signature,
        ))
      )
        return reject(p, 'denied')
      if (!peers.has(p)) return
      p.phase = 'ready'
      p.key = m.key
      p.islandId = m.islandId
      p.world = m.world
      p.address = address(m.world, m.islandId, m.key)
      send(p, { op: 'ready' })
      return
    }
    if (m.op === 'listen' && exact(m, 'op')) {
      const old = registrations.get(p.address)
      if (old && old !== p && old.until > now) return reject(p, 'busy')
      if (old && old !== p) unlisten(old)
      registrations.set(p.address, p)
      p.until = now + ttl
      counts.registrations++
      send(p, { op: 'listening', until: p.until })
      return
    }
    if (m.op === 'stop' && exact(m, 'op')) {
      unlisten(p)
      send(p, { op: 'stopped' })
      return
    }
    if (m.op === 'knock') {
      if (m.from !== p.key || m.islandId !== p.islandId || !(await validKnock(m, id, p.world, now)))
        return reject(p)
      if (!peers.has(p)) return
      const host = registrations.get(address(p.world, m.target, m.owner))
      const fail = (why) => send(p, { op: 'failed', call: m.call, why })
      if (!host || host.until <= clock()) return fail('offline')
      if (used.has(m.call)) return fail('expired')
      if (p.call || host.call || calls.size >= maxCalls || used.size >= 4096) return fail('busy')
      counts.requests++
      const c = { host, visitor: p, k: m, stage: 'approval' }
      calls.set(m.call, c)
      used.set(m.call, m.deadline)
      host.call = p.call = c
      if (!send(host, m)) end(c, 'offline')
      return
    }
    const c = p.call
    if (!c || c.k.call !== m.call) {
      if (['cancel', 'offer', 'answer', 'accept', 'decline'].includes(m.op) && sized(m.call, 16)) return
      return reject(p)
    }
    if (exact(m, 'op call') && m.op === 'cancel') {
      end(c, 'cancelled', p)
      return
    }
    if (c.host.until <= now || c.k.deadline <= now) {
      end(c, 'expired')
      return
    }
    const fromHost = p === c.host
    const expected =
      c.stage === 'approval'
        ? fromHost && ['accept', 'decline'].includes(m.op)
        : c.stage === m.op && fromHost === (c.stage === 'answer')
    if (!expected || !(await validReply(m, c.k, now))) return reject(p)
    if (p.call !== c || calls.get(c.k.call) !== c) return
    if (!send(fromHost ? c.visitor : c.host, m)) {
      end(c, 'offline')
      return
    }
    if (m.op === 'decline') {
      counts.declines++
      end(c)
    }
    if (m.op === 'accept') c.stage = 'offer'
    if (m.op === 'offer') {
      counts.offers++
      c.stage = 'answer'
    }
    if (m.op === 'answer') {
      counts.answers++
      end(c)
    }
  }
  sockets.on('connection', (ws) => {
    const p = {
      ws,
      phase: 'probe',
      exchange: new Handshake(),
      until: 0,
      last: performance.now(),
      bytes: limit * 2,
      started: clock(),
      lastPing: clock(),
      alive: true,
      queued: 0,
    }
    if (stopping || peers.size >= capacity) {
      ws.close(1013, 'busy')
      return
    }
    peers.add(p)
    counts.accepted++
    let work = Promise.resolve()
    ws.on('error', () => {
      drop(p)
      ws.terminate()
    })
    ws.on('close', () => drop(p))
    ws.on('pong', () => {
      p.alive = true
    })
    ws.on('message', (data, binary) => {
      if (!charge(p, data.length) || ++p.queued > 12) return reject(p)
      work = work
        .then(async () => {
          p.queued--
          if (!peers.has(p)) return
          if (binary !== Boolean(p.exchange.stream) || (!binary && data.length > 2048)) return reject(p)
          const raw = binary
            ? p.exchange.stream.decode(data)
            : new TextDecoder('utf-8', { fatal: true }).decode(data)
          if (raw !== undefined) await handle(p, parse(raw, limit))
        })
        .catch(() => reject(p))
    })
  })
  function expire() {
    const now = clock()
    for (const p of peers) {
      if (p.phase !== 'ready' && p.started + 12 <= now) {
        drop(p)
        p.ws.terminate()
        continue
      }
      if (p.until && p.until <= now) {
        unlisten(p)
        send(p, { op: 'expired' })
      }
      if (now >= p.lastPing + 20) {
        if (!p.alive) {
          drop(p)
          p.ws.terminate()
          continue
        }
        p.lastPing = now
        p.alive = false
        p.ws.ping()
      }
    }
    for (const c of calls.values()) if (c.k.deadline <= now) end(c, 'expired')
    for (const [call, time] of used) if (time <= now) used.delete(call)
  }
  const timer = setInterval(expire, 1000)
  timer.unref()
  return {
    id,
    expire,
    stats: () => ({ ...counts, open: peers.size, active: registrations.size, calls: calls.size }),
    listen(port = 0, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, () => {
          server.off('error', reject)
          resolve(server.address().port)
        })
      })
    },
    close() {
      stopping = true
      clearInterval(timer)
      for (const p of peers) {
        drop(p)
        p.ws.close(1001, 'stopped')
        setTimeout(() => p.ws.terminate(), 300).unref()
      }
      sockets.close()
      return new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
    },
  }
}
