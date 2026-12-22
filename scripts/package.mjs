import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, copyFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join, dirname } from 'node:path'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const { version, scripts, dependencies } = JSON.parse(
  await readFile(new URL('../package.json', import.meta.url), 'utf8'),
)
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Unsupported package version')
const zip = 'SkyOrigin-v' + version + '.zip'
// Include all versions, including the Nostr adapter's nested dependencies.
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'))
const notices = []
const seen = new Set()
for (const [path, spec] of Object.entries(lock.packages)) {
  const name = path.split('node_modules/').at(-1)
  if (
    ![
      'nostr-tools',
      '@noble/ciphers',
      '@noble/curves',
      '@noble/hashes',
      '@noble/post-quantum',
      '@scure/base',
    ].includes(name)
  )
    continue
  const id = name + ' ' + spec.version
  if (seen.has(id)) continue
  const dir = new URL('../' + path + '/', import.meta.url)
  const pkg = JSON.parse(await readFile(new URL('package.json', dir), 'utf8'))
  if (pkg.name !== name || pkg.version !== spec.version) throw Error('Check dependency ' + id)
  notices.push(id + '\n\n' + (await readFile(new URL('LICENSE', dir), 'utf8')).trim())
  seen.add(id)
}
if (!seen.has('@noble/post-quantum ' + dependencies['@noble/post-quantum']))
  throw Error('Missing PQ dependency')
await writeFile(join(dist, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n--------\n\n') + '\n')
const files = ['index.html', 'reader.html', 'START_HERE.txt', 'THIRD_PARTY_NOTICES.txt']
for (const file of files) {
  const content = await readFile(join(dist, file), 'utf8')
  if (!content.trim()) throw new Error('Empty file: ' + file)
  if (file.endsWith('.html') && /<script\b[^>]*\bsrc\s*=|<link\b[^>]*\brel=["']stylesheet/i.test(content))
    throw new Error('Expected standalone HTML: ' + file)
}
// All archives have a file allowlist. Never include local relay identities, test fixtures or saves.
async function pack(cwd, zip, files) {
  if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-cf', join(dist, zip), ...files], {
      cwd,
      windowsHide: true,
      stdio: 'inherit',
    })
  } else {
    execFileSync('zip', ['-q', '-9', '-FS', join(dist, zip), ...files], { cwd, stdio: 'inherit' })
  }
  const digest = createHash('sha256')
    .update(await readFile(join(dist, zip)))
    .digest('hex')
  await writeFile(join(dist, zip + '.sha256'), digest + '  ' + zip + '\n')
  console.log('Packaged dist/' + zip + ' · SHA-256 ' + digest)
}
await pack(dist, zip, files)
const root = fileURLToPath(new URL('../', import.meta.url))
const staging = join(root, '.cache', 'relay-release')
const ws = JSON.parse(await readFile(join(root, 'node_modules/ws/package.json'), 'utf8'))
if (ws.version !== dependencies.ws || ws.license !== 'MIT') throw new Error('Check locked ws dependency')
const library = [
  'buffer-util',
  'constants',
  'event-target',
  'extension',
  'limiter',
  'permessage-deflate',
  'receiver',
  'sender',
  'stream',
  'subprotocol',
  'validation',
  'websocket-server',
  'websocket',
]
const runtime = [
  'relay/README.md',
  ...[
    'LICENSE',
    'package.json',
    'index.js',
    'wrapper.mjs',
    'browser.js',
    ...library.map((k) => 'lib/' + k + '.js'),
  ].map((k) => 'node_modules/ws/' + k),
]
for (const name of runtime) {
  const output = join(staging, name)
  await mkdir(dirname(output), { recursive: true })
  await copyFile(join(root, name), output)
}
// Bundle the same identity, X-Wing and stream code as the game. Node uses
// the pinned local copy of ws, so a clean offline install needs no registry.
await build({
  entryPoints: [join(root, 'relay/start.mjs')],
  outfile: join(staging, 'relay/start.mjs'),
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  external: ['ws'],
  legalComments: 'inline',
})
await copyFile(join(dist, 'THIRD_PARTY_NOTICES.txt'), join(staging, 'THIRD_PARTY_NOTICES.txt'))
runtime.push('relay/start.mjs', 'THIRD_PARTY_NOTICES.txt')
const manifest = {
  name: 'skyorigin-relay',
  version,
  type: 'module',
  private: true,
  dependencies: { ws: ws.version },
  scripts: { 'relay:init': scripts['relay:init'], relay: scripts.relay },
}
await writeFile(join(staging, 'package.json'), JSON.stringify(manifest, null, 2) + '\n')
await pack(staging, 'SkyOrigin-Relay-v' + version + '.zip', ['package.json', ...runtime])
