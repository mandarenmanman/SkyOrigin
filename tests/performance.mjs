// Full, unmodified player archives. The two browsers communicate only on loopback.
// A fresh context per trial avoids persisted friends, cards and media caches.
import { report, sampleEcho, quantile } from './latency.mjs'
import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { launchPreview } from '../scripts/turn-preview.mjs'

const modes = ['direct', 'turn']
const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const initial = version + '-initial'
const versions =
  process.argv.includes('--initial') || process.argv.includes('--mixed')
    ? [initial, version]
    : process.argv.includes('--compare')
      ? [...new Set(['0.7.0', version])]
      : [version]
const trials = Number(process.env.SKY_TRIALS ?? 5)
const pings = Number(process.env.SKY_PINGS ?? 10)
assert.ok(
  Number.isInteger(trials) &&
    trials > 0 &&
    trials <= 30 &&
    Number.isInteger(pings) &&
    pings > 0 &&
    pings <= 100,
)
const builds = new Map()
for (const v of versions) {
  assert.match(v, /^\d+\.\d+\.\d+(?:-initial)?$/)
  const file = 'dist/SkyOrigin-v' + v + '.zip'
  const archive = await readFile(file)
  const digest = createHash('sha256').update(archive).digest('hex')
  assert.equal((await readFile(file + '.sha256', 'utf8')).split(/\s/)[0], digest)
  const raw = execFileSync(
    process.platform === 'win32' ? 'tar.exe' : 'unzip',
    process.platform === 'win32' ? ['-xOf', file, 'index.html'] : ['-p', file, 'index.html'],
    { maxBuffer: 40 * 1024 * 1024, windowsHide: true },
  )
  builds.set(v, { raw, digest })
}
let app
const browsers = []
const samples = []
const timeout = 25000
const select = (p, id) => p.locator('[data-do="' + id + '"]:visible').last()
const first = (p, id) => p.locator('[data-do^="' + id + '"]:visible').first()
const click = (p, id) => select(p, id).click()
async function trial(v, mode) {
  const other = process.argv.includes('--mixed') ? (v === version ? initial : version) : v
  app = await launchPreview(0, builds.get(v).raw, other === v ? undefined : builds.get(other).raw)
  const contexts = []
  const faults = []
  const net = mode === 'turn' ? 'find:demo' : 'find:local'
  try {
    const frames = []
    const open = async (browser, build) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } })
      contexts.push(ctx)
      const p = await ctx.newPage()
      p.setDefaultTimeout(timeout)
      p.on('request', (r) => {
        if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(app.url).origin)
          faults.push('unexpected network request')
      })
      p.on('pageerror', (e) => faults.push(e.name))
      p.on('websocket', (ws) => {
        if (!ws.url().startsWith('ws://127.0.0.1:')) faults.push('nonlocal discovery')
        ws.on('framesent', ({ payload }) => {
          const [op, event] = JSON.parse(payload)
          const size = Buffer.byteLength(payload)
          const kind =
            op !== 'EVENT'
              ? op
              : event.tags[0][0] === 'p'
                ? 'directed'
                : event.content.startsWith('?')
                  ? 'query'
                  : event.content.startsWith('!')
                    ? 'departure'
                    : event.content.startsWith('~')
                      ? 'packed'
                      : 'presence'
          frames.push([browser === browsers[0] ? 0 : 1, kind, size])
        })
      })
      await p.addInitScript(() => {
        const Native = RTCPeerConnection
        window.RTCPeerConnection = class extends Native {
          constructor(...args) {
            super(...args)
            window.benchPC = this
          }
        }
      })
      const response = await p.goto(app.url + (build !== v ? '&peer=1' : ''))
      assert.equal(
        await response.headerValue('X-Test-Player-SHA256'),
        createHash('sha256').update(builds.get(build).raw).digest('hex'),
      )
      await p.locator('#loading').waitFor({ state: 'detached' })
      for (const id of ['journal', 'dock', 'find:home', net]) await click(p, id)
      return p
    }
    const a = await open(browsers[0], v)
    await a.getByText('节点已确认发布', { exact: false }).first().waitFor()
    const b = await open(browsers[1], other)
    await Promise.all([first(a, 'find:ask:').waitFor(), first(b, 'find:ask:').waitFor()])
    await first(a, 'find:ask:').click()
    await first(b, 'find:yes:').waitFor()
    const start = performance.now()
    await first(b, 'find:yes:').evaluate((el) => el.click())
    await Promise.all(
      [a, b].map((p) => p.waitForFunction(() => !!document.querySelector('#dialog [data-do^="net:peer:"]'))),
    )
    const connection = Math.round(performance.now() - start)
    const paths = await Promise.all(
      [a, b].map((p) =>
        p.evaluate(async () => {
          const stats = await window.benchPC.getStats()
          const pair = stats.get(
            [...stats.values()].find((x) => x.type === 'transport').selectedCandidatePairId,
          )
          const l = stats.get(pair.localCandidateId),
            r = stats.get(pair.remoteCandidateId)
          return [l.candidateType, r.candidateType, l.relayProtocol ?? l.protocol]
        }),
      ),
    )
    for (const path of paths)
      assert.deepEqual(path.slice(0, 2), mode === 'turn' ? ['relay', 'relay'] : ['host', 'host'])
    await Promise.all(
      [a, b].map(async (p) => {
        await click(p, 'find:stop')
        await click(p, 'net:chart')
        await click(p, 'net:metrics')
      }),
    )
    const [left, right] = await Promise.all([report(a), report(b)])
    const signalBytes = left.signal.sentBytes + right.signal.sentBytes
    const recordedBytes = frames.reduce((sum, f) => sum + f[2], 0)
    assert.equal(signalBytes, recordedBytes, 'all outgoing signal frames, including departures')
    assert.ok([left, right].every((x) => x.direct[0]?.stage === 'connected'))
    const rtt = await sampleEcho(a, pings, v !== '0.7.0')
    await Promise.all(
      [a, b].map(async (p) => {
        await click(p, 'net:chart')
        await first(p, 'net:peer:').click()
      }),
    )
    await first(a, 'net:request:').click()
    await first(b, 'net:allow:').waitFor()
    const begin = performance.now()
    await first(b, 'net:allow:').evaluate((el) => el.click())
    await a.waitForFunction(() => !!document.querySelector('[data-do^="net:enter:"]'))
    const grant = Math.round(performance.now() - begin)
    await first(a, 'net:enter:').click()
    await select(a, 'net:back').waitFor()
    await click(a, 'net:back')
    assert.deepEqual(faults, [])
    return {
      v,
      other,
      mode,
      connection,
      grant,
      rtt,
      paths,
      handshakes: [left.direct[0].handshakeMs, right.direct[0].handshakeMs],
      dataBytes: left.direct[0].sentBytes + right.direct[0].sentBytes,
      signalBytes,
      frames,
    }
  } catch (error) {
    for (const ctx of contexts)
      for (const p of ctx.pages())
        console.log(
          (
            await p
              .locator('.pane')
              .innerText({ timeout: 500 })
              .catch(() => '')
          ).slice(0, 360),
        )
    console.log(faults)
    throw error
  } finally {
    await Promise.all(contexts.map((ctx) => ctx.close()))
    await app.close()
    app = undefined
  }
}
try {
  for (const channel of [process.env.SKY_BROWSER || 'msedge', process.env.SKY_PEER_BROWSER || 'chrome'])
    browsers.push(await chromium.launch({ channel, headless: true }))
  for (let i = 0; i < trials; i++)
    for (const mode of modes)
      for (const v of i % 2 ? [...versions].reverse() : versions) {
        const s = await trial(v, mode)
        samples.push(s)
        console.log(
          v,
          mode,
          i + 1,
          'accept',
          s.connection,
          'ms, handshake',
          s.handshakes,
          'ms, RTT',
          s.rtt,
          'ms',
        )
      }
  const summary = []
  for (const v of versions)
    for (const mode of modes) {
      const runs = samples.filter((s) => s.v === v && s.mode === mode)
      const med = (k) =>
        quantile(
          runs.flatMap((s) => s[k]),
          0.5,
        )
      summary.push({
        v,
        mode,
        runs: runs.length,
        connectMs: med('connection'),
        handshakeMs: med('handshakes'),
        rttMs: med('rtt'),
        p95Ms: quantile(
          runs.flatMap((s) => s.rtt),
          0.95,
        ),
        grantMs: med('grant'),
        dataBytes: med('dataBytes'),
        signalBytes: med('signalBytes'),
      })
    }
  console.table(summary)
  await mkdir('.cache', { recursive: true })
  await writeFile(
    process.argv.includes('--mixed') ? '.cache/network-mixed.json' : '.cache/network-performance.json',
    JSON.stringify(
      {
        recordedAt: new Date().toISOString(),
        trials,
        pings,
        browsers: browsers.map((b) => b.version()),
        archives: Object.fromEntries([...builds].map(([v, b]) => [v, b.digest])),
        summary,
        samples,
      },
      null,
      2,
    ) + '\n',
  )
} finally {
  await Promise.all(browsers.map((b) => b.close()))
  await app?.close()
}
