import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto'
import { mkdir, mkdtemp, readFile, writeFile, unlink } from 'node:fs/promises'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import WebSocket from 'ws'
import { fixture } from './relay-fixture.mjs'
import { bindIdentity } from '../src/net/identity.ts'
import { nonce } from '../src/net/protocol.ts'
import { checkHello } from '../src/relay/wire.ts'

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
await mkdir('.cache', { recursive: true })
const root = await mkdtemp(resolve('.cache', 'verify-sky-'))
const windows = process.platform === 'win32'
const binary = windows ? 'tar.exe' : 'unzip'
async function extract(name) {
  const zip = resolve('dist', name),
    cwd = join(root, name.slice(0, -4))
  const args = windows ? ['-tf', zip] : ['-Z1', zip]
  const files = execFileSync(binary, args, { encoding: 'utf8' }).trim().split(/\r?\n/).filter(Boolean)
  assert.equal(files.length, new Set(files).size)
  for (const file of files) {
    assert.ok(/^[a-zA-Z0-9_./-]+$/.test(file) && !file.startsWith('/') && !file.includes('..'))
    assert.doesNotMatch(
      file,
      /\.local|private|\.pem|identity\.ml-dsa|\.key|\.cache|\.log|config\.json|^tests\//i,
    )
  }
  const sum = createHash('sha256')
    .update(await readFile(zip))
    .digest('hex')
  assert.equal((await readFile(zip + '.sha256', 'utf8')).trim(), sum + '  ' + name)
  await mkdir(cwd)
  execFileSync(binary, windows ? ['-xf', zip] : ['-q', zip], { cwd, windowsHide: true })
  return { files, cwd }
}
const game = await extract('SkyOrigin-v' + pkg.version + '.zip')
assert.deepEqual(game.files.sort(), [
  'START_HERE.txt',
  'THIRD_PARTY_NOTICES.txt',
  'index.html',
  'reader.html',
])
const notices = await readFile(join(game.cwd, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
for (const lib of [
  'nostr-tools ' + pkg.dependencies['nostr-tools'],
  '@noble/post-quantum ' + pkg.dependencies['@noble/post-quantum'],
  '@noble/ciphers',
  '@noble/curves',
  '@noble/hashes',
  '@scure/base',
])
  assert.ok(notices.includes(lib))
for (const name of game.files)
  assert.equal((await readFile(join(game.cwd, name))).equals(await readFile(join('dist', name))), true)
assert.ok((await readFile(join(game.cwd, 'START_HERE.txt'), 'utf8')).includes(pkg.version))
const { cwd, files } = await extract('SkyOrigin-Relay-v' + pkg.version + '.zip')
assert.ok(files.includes('node_modules/ws/LICENSE') && files.includes('relay/README.md'))
assert.ok(createRequire(join(cwd, 'package.json')).resolve('ws').startsWith(join(cwd, 'node_modules')))
const local = join(cwd, 'relay', '.local')
const init = ['--experimental-strip-types', 'relay/start.mjs', '--init']
const opts = { cwd, windowsHide: true, encoding: 'utf8' }
const test = await fixture()
let child, client
try {
  const output = execFileSync(process.execPath, init, opts)
  const key = await readFile(join(local, 'identity.pem'))
  const seed = await readFile(join(local, 'identity.ml-dsa-65'))
  assert.equal(seed.length, 32)
  const edPrivate = createPrivateKey(key)
  const ed = await crypto.subtle.importKey(
    'pkcs8',
    edPrivate.export({ format: 'der', type: 'pkcs8' }),
    'Ed25519',
    false,
    ['sign'],
  )
  const id = (
    await bindIdentity(
      'relay',
      ed,
      Buffer.from(createPublicKey(edPrivate).export({ format: 'jwk' }).x, 'base64url'),
      seed,
    )
  ).key
  assert.ok(!output.includes(seed.toString('base64url')))
  assert.equal(await readFile(join(cwd, 'THIRD_PARTY_NOTICES.txt'), 'utf8'), notices)
  assert.ok(output.includes(id) && !output.includes('PRIVATE KEY'))
  assert.notEqual(spawnSync(process.execPath, init, opts).status, 0)
  assert.ok(key.equals(await readFile(join(local, 'identity.pem'))))
  assert.ok(seed.equals(await readFile(join(local, 'identity.ml-dsa-65'))))
  seed.fill(0)
  const config = JSON.parse(await readFile(join(local, 'config.json'), 'utf8'))
  assert.equal(config.host, '127.0.0.1')
  const probe = createServer()
  probe.listen(0, config.host)
  await once(probe, 'listening')
  config.port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  await writeFile(join(local, 'config.json'), JSON.stringify(config))
  await writeFile(join(local, 'tls-key.pem'), test.tls.key, { mode: 0o600 })
  await writeFile(join(local, 'cert.pem'), test.cert)
  child = spawn(process.execPath, init.slice(0, -1), {
    cwd,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const deadline = AbortSignal.timeout(12000)
  const [line] = await once(child.stdout, 'data', { signal: deadline })
  assert.ok(String(line).includes(id))
  client = new WebSocket('wss://127.0.0.1:' + config.port + config.path, { ca: test.cert })
  await once(client, 'open', { signal: deadline })
  const challenge = nonce()
  client.send(JSON.stringify({ op: 'probe', client: challenge }))
  const [packet] = await once(client, 'message', { signal: deadline })
  assert.ok(await checkHello(JSON.parse(String(packet)), id, challenge))
  console.log(
    'Release checks OK. Player files match the build. Extracted relay preserves identity, resolves its own ws and serves verified WSS on loopback.',
  )
} finally {
  client?.terminate()
  if (child && child.exitCode === null && child.signalCode === null) {
    const ending = once(child, 'exit')
    child.kill()
    await ending
  }
  for (const name of ['tls-key.pem', 'identity.pem', 'identity.ml-dsa-65', 'cert.pem', 'config.json'])
    await unlink(join(local, name)).catch((e) => {
      if (e.code !== 'ENOENT') throw e
    })
  await test.close()
}
