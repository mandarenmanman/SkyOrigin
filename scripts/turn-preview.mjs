import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { attachNearby, sameComputer } from './nearby.mjs'
import { startTurn } from './turn-process.mjs'

// A separate loopback origin keeps test identities out of normal preview saves.
// No credential file is ever served. The helper is started only on explicit click.
export async function launchPreview(port = 4174, playerBytes, peerBytes) {
  let helper
  let closing = false
  async function service() {
    if (closing) throw Error('Preview is closing')
    if (!helper)
      helper = startTurn({ lifetime: '2h' }).catch((e) => {
        helper = undefined
        throw e
      })
    const current = helper
    const active = await current
    if (active.ended || active.profile.expires * 1000 <= Date.now()) {
      if (helper === current) {
        helper = undefined
        await active.close()
      }
      return service()
    }
    return active
  }
  const app = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    const fail = (status) => {
      res.writeHead(status)
      res.end()
    }
    if (req.headers.host !== '127.0.0.1:' + app.address()?.port) return fail(403)
    if (req.url === '/__skyorigin/turn') {
      if (req.method !== 'POST' || !sameComputer(req) || req.headers['x-skyorigin'] !== 'local-turn')
        return fail(403)
      return void service()
        .then((s) => {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify(s.profile))
        })
        .catch(() => fail(503))
    }
    if (req.method !== 'GET') return fail(405)
    if (req.url === '/') {
      res.writeHead(302, { Location: '/?turn=1' })
      res.end()
      return
    }
    const alternate = peerBytes && req.url === '/?turn=1&peer=1'
    if (!alternate && req.url !== '/?turn=1') return fail(404)
    const bytes = alternate ? peerBytes : playerBytes
    void (bytes ? Promise.resolve(bytes) : readFile(new URL('../dist/index.html', import.meta.url)))
      .then((data) => {
        if (bytes) res.setHeader('X-Test-Player-SHA256', createHash('sha256').update(data).digest('hex'))
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        res.end(data)
      })
      .catch(() => fail(503))
  })
  const wss = attachNearby(app)
  app.listen(port, '127.0.0.1')
  await once(app, 'listening')
  return {
    url: 'http://127.0.0.1:' + app.address().port + '/?turn=1',
    stats: async () => (helper ? (await helper).stats() : undefined),
    async close() {
      closing = true
      for (const peer of wss.clients) peer.terminate()
      const done = new Promise((resolve) => app.close(resolve))
      app.closeAllConnections()
      if (helper) await (await helper).close()
      await done
    },
  }
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const preview = await launchPreview()
  console.log('SkyOrigin TURN demo', preview.url)
  const finish = () => void preview.close()
  process.once('SIGINT', finish)
  process.once('SIGTERM', finish)
}
