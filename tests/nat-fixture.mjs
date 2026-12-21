import { createSocket } from 'node:dgram'
import { once } from 'node:events'
import { networkInterfaces } from 'node:os'

// A two-endpoint UDP test fixture. All four sockets bind to the loopback range.
// No destination is accepted from payloads. Only the two ports that sent their
// own STUN Binding requests on this machine can ever exchange packets.
const cookie = 0x2112a442
function mapped(request, port, address) {
  // Minimal IPv4 STUN Binding success response, RFC 8489 sections 5 and 14.2.
  const out = Buffer.alloc(32)
  request.copy(out, 4, 4, 20)
  out.writeUInt16BE(0x0101, 0)
  out.writeUInt16BE(12, 2)
  out.writeUInt16BE(0x20, 20)
  out.writeUInt16BE(8, 22)
  out[25] = 1
  out.writeUInt16BE(port ^ (cookie >>> 16), 26)
  out.writeUInt32BE((0x7f000000 + address) ^ cookie, 28)
  return out
}
export async function mappings(blocked = false) {
  const sockets = []
  const local = new Set(
    Object.values(networkInterfaces())
      .flat()
      .filter((i) => i.family === 'IPv4')
      .map((i) => i.address),
  )
  const close = () => {
    for (const socket of sockets.splice(0)) socket.close()
  }
  const bind = async (octet) => {
    const s = createSocket('udp4')
    s.bind(0, '127.0.0.' + octet)
    await once(s, 'listening')
    sockets.push(s)
    return s
  }
  const same = (a, b) => a && b && a.address === b.address && a.port === b.port
  const peers = []
  try {
    for (const octet of [2, 3]) {
      const stun = await bind(1),
        outer = await bind(octet)
      const side = {
        url: 'stun:127.0.0.1:' + stun.address().port,
        outer,
        requests: 0,
        forwarded: 0,
        dropped: 0,
      }
      peers.push(side)
      stun.on('message', (buf, source) => {
        if (
          !local.has(source.address) ||
          source.port < 1024 ||
          buf.length < 20 ||
          buf.length > 512 ||
          buf.readUInt16BE(0) !== 1 ||
          buf.readUInt16BE(2) !== buf.length - 20 ||
          buf.readUInt32BE(4) !== cookie
        )
          return
        if (side.inside && !same(side.inside, source)) return
        if (++side.requests > 80) return
        side.inside = source
        stun.send(mapped(buf, outer.address().port, octet), source.port, source.address)
      })
      outer.on('message', (buf, source) => {
        const other = peers.find((p) => p !== side)
        if (!side.inside || !same(other?.inside, source) || buf.length > 4096 || side.forwarded >= 4096)
          return
        if (blocked) {
          side.dropped++
          return
        }
        // Packet from B to A's mapping reaches A from B's mapping (and vice versa).
        other.outer.send(buf, side.inside.port, side.inside.address)
        side.forwarded++
      })
    }
    return {
      urls: peers.map((p) => p.url),
      counts: () => peers.map(({ requests, forwarded, dropped }) => ({ requests, forwarded, dropped })),
      close,
    }
  } catch (error) {
    close()
    throw error
  }
}
