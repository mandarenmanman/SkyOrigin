import { WebSocket, WebSocketServer } from 'ws'

// Serve only this preview on this computer. No discovery history or outbound connections.
export const nearbyPath = '/__skyorigin/nearby'
export function sameComputer(req) {
  const { origin, host } = req.headers
  return (
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
    /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(host ?? '') &&
    origin === (req.socket.encrypted ? 'https://' : 'http://') + host
  )
}
const kind = 25943
const topic = (v) => typeof v === 'string' && /^[\w-]{43}$/.test(v)
const hex = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)

function send(ws, message) {
  if (ws.readyState !== WebSocket.OPEN) return
  if (ws.bufferedAmount > 256 * 1024) return ws.close(1013)
  ws.send(JSON.stringify(message))
}

// A small live-only NIP-01 subset. Each client independently verifies both signatures.
export function attachNearby(server) {
  if (!server) return
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024, perMessageDeflate: false })
  const subscriptions = new Map()
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== nearbyPath) return
    if (!sameComputer(req) || wss.clients.size >= 32) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req))
  })
  wss.on('connection', (ws, req) => {
    let tokens = 48
    let last = Date.now()
    ws.on('error', () => ws.terminate())
    ws.on('close', () => subscriptions.delete(ws))
    ws.on('message', (bytes, binary) => {
      const now = Date.now()
      tokens = Math.min(48, tokens + (now - last) / 250) - 1
      last = now
      if (binary || tokens < 0) return ws.close(1008)
      let msg
      try {
        msg = JSON.parse(bytes.toString())
      } catch {
        return ws.close(1007)
      }
      if (!Array.isArray(msg)) return ws.close(1008)
      const [op, id, a, b] = msg
      if (
        op === 'REQ' &&
        msg.length === 4 &&
        typeof id === 'string' &&
        id.length <= 64 &&
        a?.kinds?.[0] === kind &&
        b?.kinds?.[0] === kind &&
        Array.isArray(a['#t']) &&
        a['#t'].length === 1 &&
        topic(a['#t'][0]) &&
        Array.isArray(b['#p']) &&
        b['#p'].length === 1 &&
        hex(b['#p'][0])
      ) {
        subscriptions.set(ws, { id, origin: req.headers.origin, t: a['#t'][0], p: b['#p'][0] })
        return send(ws, ['EOSE', id])
      }
      const sub = subscriptions.get(ws)
      if (op === 'CLOSE' && sub && id === sub.id) return subscriptions.delete(ws)
      const event = id
      if (
        op !== 'EVENT' ||
        msg.length !== 2 ||
        !sub ||
        event?.kind !== kind ||
        event.pubkey !== sub.p ||
        !hex(event.id) ||
        !Array.isArray(event.tags) ||
        event.tags.length !== 1 ||
        !Array.isArray(event.tags[0])
      )
        return ws.close(1008)
      const [field, value] = event.tags[0]
      if (!(field === 't' ? value === sub.t : field === 'p' && hex(value))) return ws.close(1008)
      for (const [client, other] of subscriptions)
        if (client !== ws && sub.origin === other.origin && sub.t === other.t && other[field] === value)
          send(client, ['EVENT', other.id, event])
      send(ws, ['OK', event.id, true, ''])
    })
  })
  server.on('close', () => {
    for (const client of wss.clients) client.terminate()
    wss.close()
  })
  return wss
}
