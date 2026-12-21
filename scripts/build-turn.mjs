import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { binary } from './turn-process.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const cwd = join(root, 'turn')
const cache = join(root, '.cache'),
  dist = join(root, 'dist')
const windows = process.platform === 'win32'
const version = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('Check project version')
const env = { ...process.env, CGO_ENABLED: '0', GOWORK: 'off' }
const invoke = (exe, args, options = {}) =>
  execFileSync(exe, args, { cwd, env, windowsHide: true, encoding: 'utf8', ...options })
const go = (...args) => invoke('go', args).trim()
const release = process.argv.includes('--package')
await mkdir(cache, { recursive: true })
go('mod', 'download')
console.log(go('mod', 'verify'))
go('test', '-mod=readonly', '-count=1', './...')
const native = go('env', 'GOOS'),
  arch = go('env', 'GOARCH')
if (arch !== 'amd64' && arch !== 'arm64') throw Error('Use an x64 or arm64 development host')
const targets = new Set([native + '/' + arch])
if (windows) targets.add('linux/amd64')
if (release) {
  targets.add('windows/amd64')
  targets.add('linux/amd64')
  await mkdir(dist, { recursive: true })
}
for (const target of targets) {
  const [os, cpu] = target.split('/')
  env.GOOS = os
  env.GOARCH = cpu
  const suffix = os === 'windows' ? '.exe' : ''
  const output =
    target === native + '/' + arch ? join(root, binary) : join(cache, 'skyorigin-turn-' + os + suffix)
  go('build', '-mod=readonly', '-trimpath', '-buildvcs=false', '-ldflags=-s -w', '-o', output, '.')
  console.log('TURN build OK', target)
  if (!release || cpu !== 'amd64' || !['windows', 'linux'].includes(os)) continue

  // Read the licenses of modules actually linked into this executable.
  const libs = new Set(
    go(
      'list',
      '-mod=readonly',
      '-deps',
      '-f',
      '{{with .Module}}{{if not .Main}}{{.Path}}@{{.Version}}|{{.Dir}}{{end}}{{end}}',
      '.',
    )
      .split(/\r?\n/)
      .filter(Boolean),
  )
  const notices = ['Go standard library\n' + (await readFile(join(go('env', 'GOROOT'), 'LICENSE'), 'utf8'))]
  for (const entry of [...libs].sort()) {
    const [name, dir] = entry.split('|')
    const license = await readFile(join(dir, 'LICENSE'), 'utf8')
    notices.push(name + '\n' + license)
  }
  if (!notices.some((v) => v.startsWith('github.com/pion/turn/'))) throw Error('TURN license missing')
  const work = join(cache, 'turn-release-' + os)
  await mkdir(work, { recursive: true })
  const name = 'SkyOrigin-TURN' + suffix
  const exe = join(work, name)
  await copyFile(output, exe)
  await chmod(exe, 0o755)
  await copyFile(join(cwd, 'README.md'), join(work, 'README.md'))
  await writeFile(join(work, 'THIRD_PARTY_NOTICES.txt'), notices.join('\n\n') + '\n')
  const zipName = 'SkyOrigin-TURN-v' + version + '-' + os + '-x64.zip'
  const zip = join(dist, zipName)
  const files = [name, 'README.md', 'THIRD_PARTY_NOTICES.txt']
  if (windows) invoke('tar.exe', ['-a', '-cf', zip, ...files], { cwd: work })
  else invoke('zip', ['-q', '-9', '-FS', zip, ...files], { cwd: work })
  const digest = createHash('sha256')
    .update(await readFile(zip))
    .digest('hex')
  await writeFile(zip + '.sha256', digest + '  ' + zipName + '\n')
  console.log('Packaged', zipName, digest)
}
