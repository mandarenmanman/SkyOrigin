import { generateKeyPairSync, X509Certificate, createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, mkdir, unlink, rmdir } from 'node:fs/promises'
import { resolve, dirname, join } from 'node:path'
import { createRelay } from '../relay/server.mjs'
import { worldId } from '../src/net/protocol.ts'

function openssl() {
  if (process.env.OPENSSL) return process.env.OPENSSL
  if (process.platform === 'win32') {
    const git = execFileSync('where.exe', ['git'], { encoding: 'utf8' }).split(/\r?\n/)[0]
    const candidate = join(dirname(dirname(git)), 'usr', 'bin', 'openssl.exe')
    if (existsSync(candidate)) return candidate
  }
  return 'openssl'
}
// Each run trusts only this temporary certificate in its own test sessions.
export async function fixture() {
  await mkdir('.cache', { recursive: true })
  const dir = await mkdtemp(resolve('.cache', 'relay-'))
  const files = ['key.pem', 'cert.pem'].map((file) => join(dir, file))
  let cert, key
  try {
    execFileSync(
      openssl(),
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        files[0],
        '-out',
        files[1],
        '-days',
        '1',
        '-subj',
        '/CN=localhost',
        '-addext',
        'subjectAltName=DNS:localhost,IP:127.0.0.1',
      ],
      { stdio: 'pipe' },
    )
    ;[key, cert] = await Promise.all(files.map((file) => readFile(file)))
  } finally {
    for (const file of files) if (existsSync(file)) await unlink(file)
    await rmdir(dir)
  }
  const pub = new X509Certificate(cert).publicKey.export({ type: 'spki', format: 'der' })
  const pin = createHash('sha256').update(pub).digest('base64')
  const nodes = new Set(),
    urls = []
  const config = { tls: { cert, key }, worlds: [worldId], accounts: 'any' }
  async function start(settings = {}) {
    const { privateKey } = generateKeyPairSync('ed25519')
    const r = createRelay({ ...config, key: privateKey, ...settings })
    const port = await r.listen()
    const url = 'wss://127.0.0.1:' + port + '/relay'
    nodes.add(r)
    urls.push(url)
    return {
      id: r.id,
      url,
      info: { id: r.id, url },
      stats: r.stats,
      expire: r.expire,
      close: async () => {
        if (nodes.delete(r)) await r.close()
      },
    }
  }
  return {
    cert,
    tls: config.tls,
    pin,
    urls,
    start,
    close: async () => {
      await Promise.all([...nodes].map((n) => n.close()))
      nodes.clear()
    },
  }
}
