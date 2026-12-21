import assert from 'node:assert/strict'
import { createServer } from 'node:https'
import { once } from 'node:events'
import { WebSocketServer } from 'ws'
import { verifyEvent } from 'nostr-tools/pure'
import { eventKind } from '../src/discovery/mode.ts'

export async function signalNode(f, events, subscribed, host = '127.0.0.1') {
  assert.ok(host === '127.0.0.1' || host === '192.0.2.1')
  const server = createServer(f.tls)
  const wss = new WebSocketServer({ server })
  const clients = new Map()
  wss.on('connection', (ws, req) => {
    ws.on('error', () => ws.terminate())
    ws.on('close', () => clients.delete(ws))
    const send = (msg) => ws.send(JSON.stringify(msg))
    ws.on('message', (bytes) => {
      const [op, id, t, p] = JSON.parse(bytes.toString())
      if (op === 'CLOSE') return clients.delete(ws)
      if (op === 'REQ') {
        assert.deepEqual(t.kinds, [eventKind])
        assert.deepEqual(p.kinds, [eventKind])
        assert.equal(t.limit, 0)
        assert.equal(p.limit, 0)
        assert.equal(p['#p'].length, 1)
        assert.ok(t['#t'].length > 0 && t['#t'].length <= 8)
        subscribed?.()
        if (req.url === '/reject') return send(['CLOSED', id, 'restricted: disabled'])
        clients.set(ws, { id, t: t['#t'], p: p['#p'] })
        send(['EOSE', id])
        return
      }
      assert.equal(op, 'EVENT')
      const event = id
      assert.ok(verifyEvent(event))
      if (req.url === '/slow') return send(['OK', event.id, false, 'rate-limited: throttled'])
      assert.equal(event.kind, eventKind)
      events.push(event)
      send(['OK', event.id, true, ''])
      const [[field, key]] = event.tags
      for (const [peer, sub] of clients) {
        if (!sub[field].includes(key)) continue
        // Inject a corrupted event first, then deliver the same good event twice.
        for (const e of [{ ...event, sig: '0'.repeat(128) }, event, event])
          peer.send(JSON.stringify(['EVENT', sub.id, e]))
      }
    })
  })
  server.listen(0, host)
  await once(server, 'listening')
  const url = 'wss://' + host + ':' + server.address().port + '/'
  f.urls.push(url, url + 'reject', url + 'slow')
  const relay = {
    url,
    clients,
    close: async () => {
      for (const s of wss.clients) s.terminate()
      wss.close()
      await new Promise((r) => server.close(r))
    },
  }

  return relay
}
