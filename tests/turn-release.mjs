import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, chmod, unlink, rmdir } from 'node:fs/promises'
import { join, resolve, relative } from 'node:path'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright-core'
import { startTurn } from '../scripts/turn-process.mjs'

const windows = process.platform === 'win32'
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
await mkdir('.cache', { recursive: true })
const lab = await mkdtemp(resolve('.cache', 'verify-turn-'))
const extracted = []
const browser = await chromium.launch({ channel: process.env.SKY_BROWSER ?? 'chrome', headless: true })
async function exchange(profile) {
  const p = await browser.newPage()
  try {
    return await p.evaluate(async (cfg) => {
      const peers = cfg.urls.map(
        (urls) =>
          new RTCPeerConnection({
            iceTransportPolicy: 'relay',
            iceServers: [{ urls, username: cfg.username, credential: cfg.credential }],
          }),
      )
      const [a, b] = peers
      try {
        const done = new Promise((resolve) => {
          const ch = a.createDataChannel('sky')
          b.ondatachannel = (e) => {
            e.channel.onmessage = (m) => e.channel.send(m.data + '-received')
          }
          ch.onopen = () => ch.send('test')
          ch.onmessage = (m) => resolve(m.data === 'test-received')
          setTimeout(() => resolve(false), 18000)
        })
        const pass = async (from, to, sdp) => {
          await from.setLocalDescription(sdp)
          for (let i = 0; i < 60 && from.iceGatheringState !== 'complete'; i++)
            await new Promise((r) => setTimeout(r, 100))
          const desc = from.localDescription
          if (!desc.sdp.includes(' typ relay ')) throw Error('Expected TURN allocation')
          await to.setRemoteDescription(desc)
        }
        await pass(a, b, await a.createOffer())
        await pass(b, a, await b.createAnswer())
        if (!(await done)) throw Error('No round trip')
        return await Promise.all(
          peers.map(async (pc) => {
            const stats = await pc.getStats()
            const pair = stats.get(
              [...stats.values()].find((s) => s.type === 'transport').selectedCandidatePairId,
            )
            const local = stats.get(pair.localCandidateId)
            const remote = stats.get(pair.remoteCandidateId)
            return [local.candidateType, remote.candidateType, local.relayProtocol]
          }),
        )
      } finally {
        for (const pc of peers) pc.close()
      }
    }, profile)
  } finally {
    await p.close()
  }
}
// Verify the two private files that a host distributes. Keep all credentials in
// the fresh extraction directory and fail without printing their contents.
async function checkFiles(executable, cwd) {
  const hostPath = join(cwd, 'turn-access-host.json')
  const guestPath = join(cwd, 'turn-access-guest.json')
  const retryPath = join(cwd, 'turn-access-retry.json')
  const args = [
    '-listen',
    '127.0.0.1:0',
    '-transport',
    'both',
    '-lifetime',
    '1m',
    '-host-access-file',
    hostPath,
    '-access-file',
  ]
  const options = { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
  const service = spawn(executable, [...args, guestPath], options)
  const stopped = once(service, 'close')
  try {
    const [msg] = await once(service.stdout, 'data', { signal: AbortSignal.timeout(8000) })
    assert.match(String(msg), /^SkyOrigin TURN ready\./)
    const read = async (path) => JSON.parse(await readFile(path, 'utf8'))
    const host = await read(hostPath),
      guest = await read(guestPath)
    assert.ok(
      host.username === guest.username &&
        host.credential === guest.credential &&
        host.expires === guest.expires,
    )
    assert.equal(host.urls.length, 1)
    assert.ok(host.urls[0] === guest.urls[0] && guest.urls[1].endsWith('?transport=tcp'))
    const pair = await exchange({ ...guest, urls: [host.urls[0], guest.urls[1]] })
    assert.deepEqual(pair, [
      ['relay', 'relay', 'udp'],
      ['relay', 'relay', 'tcp'],
    ])
    const retry = spawnSync(executable, [...args, retryPath], { ...options, timeout: 5000 })
    assert.equal(retry.status, 1)
    assert.ok((await read(hostPath)).credential === host.credential)
    await assert.rejects(readFile(retryPath), { code: 'ENOENT' })
    console.log('Separate host and guest files: relay echo, no overwrite, rollback OK')
  } finally {
    if (service.exitCode === null) service.kill()
    await stopped
    for (const f of [hostPath, guestPath, retryPath])
      await unlink(f).catch((e) => {
        if (e.code !== 'ENOENT') throw e
      })
  }
}
try {
  for (const os of ['windows', 'linux']) {
    const name = 'SkyOrigin-TURN-v' + version + '-' + os + '-x64.zip'
    const file = resolve('dist', name)
    const exe = 'SkyOrigin-TURN' + (os === 'windows' ? '.exe' : '')
    const hash = createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
    assert.equal((await readFile(file + '.sha256', 'utf8')).trim(), hash + '  ' + name)
    const list = execFileSync(windows ? 'tar.exe' : 'unzip', [windows ? '-tf' : '-Z1', file], {
      encoding: 'utf8',
      windowsHide: true,
    })
      .trim()
      .split(/\r?\n/)
    assert.deepEqual(list.sort(), [exe, 'README.md', 'THIRD_PARTY_NOTICES.txt'].sort())
    const cwd = join(lab, os)
    await mkdir(cwd)
    execFileSync(windows ? 'tar.exe' : 'unzip', [windows ? '-xf' : '-q', file], { cwd, windowsHide: true })
    extracted.push({ cwd, list })
    const notice = await readFile(join(cwd, 'THIRD_PARTY_NOTICES.txt'), 'utf8')
    for (const module of ['Go standard library', 'github.com/pion/turn/v5', 'golang.org/x/time'])
      assert.ok(notice.includes(module))
    const path = join(cwd, exe)
    await chmod(path, 0o755)
    assert.ok((await readFile(path)).equals(await readFile('.cache/turn-release-' + os + '/' + exe)))
    const guest = windows && os === 'linux' && process.argv.includes('--wsl')
    if (!guest && ((windows ? 'windows' : 'linux') !== os || process.arch !== 'x64')) {
      console.log(os, 'archive contents and digest verified, not executed on this host')
      continue
    }
    if (!guest) await checkFiles(path, cwd)
    const svc = await startTurn({
      executable: guest ? './' + relative(process.cwd(), path).replaceAll('\\', '/') : path,
      transport: 'both',
      distro: guest ? (process.env.SKY_WSL_DISTRO ?? 'Ubuntu-26.04') : undefined,
    })
    try {
      assert.equal((await svc.stats()).active, 0)
      const host = await svc.hostProfile()
      assert.deepEqual(host.urls, [svc.profile.urls[0]])
      assert.ok(host.urls[0].endsWith('?transport=udp'))
      assert.deepEqual(await exchange(svc.profile), [
        ['relay', 'relay', 'udp'],
        ['relay', 'relay', 'tcp'],
      ])
      const traffic = await svc.stats()
      assert.ok(traffic.created >= 2 && traffic.bytes > 0 && traffic.packets > 0)
      console.log(os, 'x64: verified archive, private UDP ↔ TCP WebRTC echo via extracted TURN', traffic)
    } finally {
      await svc.close()
    }
  }
} finally {
  await browser.close()
  for (const { cwd, list } of extracted) {
    for (const file of list) await unlink(join(cwd, file))
    await rmdir(cwd)
  }
  await rmdir(lab)
}
