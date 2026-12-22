import { chromium } from 'playwright-core'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

export const failures = []
const browsers = []
export async function player(name, portrait = false, url = 'dist/index.html', relay) {
  const preview = /^http:\/\/127\.0\.0\.1:\d+\/(?:\?turn=1)?$/.test(url)
  const game = preview || url === 'dist/index.html'
  await mkdir('.cache', { recursive: true })
  const channel = (browsers.length && process.env.SKY_PEER_BROWSER) || process.env.SKY_BROWSER || 'chrome'
  const browser = await chromium.launch({
    channel,
    headless: true,
    args: relay?.pin ? ['--ignore-certificate-errors-spki-list=' + relay.pin] : [],
  })
  browsers.push(browser)
  const context = await browser.newContext({
    viewport: portrait ? { width: 390, height: 844 } : { width: 1280, height: 720 },
  })
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  page.on('pageerror', (e) => failures.push(name + ': ' + e.message))
  page.on('request', (r) => {
    if (/^https?:|^wss?:/.test(r.url()) && !relay?.urls.includes(r.url()))
      failures.push('Unexpected network request')
  })
  page.on('websocket', (ws) => {
    if (!relay?.urls.includes(ws.url())) failures.push('Unexpected WebSocket')
  })
  await page.addInitScript(() => {
    // Test-only instrumentation, keep summaries and never store private keys or candidate addresses.
    window.transcript = []
    window.servers = []
    window.rtc = []
    const RTC = window.RTCPeerConnection
    window.RTCPeerConnection = class extends RTC {
      constructor(config) {
        super(config)
        window.servers.push(config.iceServers.map(({ urls }) => ({ urls })))
        window.rtc.push(this)
      }
    }
    const summary = (m) => {
      const line = {
        type: m.type,
        op: m.op,
        seq: m.seq,
        offset: m.offset,
        hash: m.hash,
        fields: Object.keys(m).sort(),
      }
      if (m.type === 'card') {
        line.island = m.islandId
        line.card = m.signature
        line.at = performance.now()
      }
      if (m.type === 'hello') line.challenge = m.nonce
      if (m.type === 'proof') line.proof = m.signature
      if (m.type === 'relay/1') line.scope = m.audience === 'public' ? 'public' : 'private'
      if (m.type === 'visit/1' && m.op === 'part') {
        const data = atob(m.data.replaceAll('-', '+').replaceAll('_', '/'))
        line.book = new TextDecoder().decode(Uint8Array.from(data, (c) => c.charCodeAt(0)))
      }
      if (m.type === 'postcard/1' && m.op === 'index') line.titles = m.items.map((i) => i[2])
      window.transcript.push(line)
      window.lastAppPacket = line
      if (m.type === 'shop/1' && m.op === 'basket') line.size = m.size
    }
    // Observe logical messages at the sending endpoint, independently inspect
    // actual channel frames. No decryption keys or hooks in the shipped build.
    const prefix = 'SkyOrigin/0.2/data\n'
    const encode = TextEncoder.prototype.encode
    TextEncoder.prototype.encode = function (text) {
      if (typeof text === 'string' && text.startsWith(prefix)) {
        const m = JSON.parse(text.slice(prefix.length))
        if (m.type) summary(m)
        else {
          if (
            !['login', 'listen', 'stop', 'knock', 'accept', 'decline', 'cancel', 'offer', 'answer'].includes(
              m.op,
            )
          )
            throw Error('Unexpected signal')
          window.signalOps ??= []
          window.signalOps.push(m.op)
        }
      }
      return encode.call(this, text)
    }
    window.wireStats = { hello: 0, sealed: 0 }
    const send = RTCDataChannel.prototype.send
    RTCDataChannel.prototype.send = function (text) {
      if (typeof text === 'string') {
        const m = JSON.parse(text)
        if (m.type !== 'hello' || !m.exchange) throw Error('Unsealed traffic')
        summary(m)
        window.wireStats.hello++
      } else {
        if (!ArrayBuffer.isView(text) || text[0] !== 2) throw Error('Unexpected wire record')
        window.wireStats.sealed++
      }
      return send.call(this, text)
    }
  })
  const $ = (sel) => page.locator(sel)
  const action = (id) => $('[data-do="' + id + '"]:visible').last()
  const click = (id) => action(id).click()
  const wait = (id) => action(id).waitFor()
  const settle = () => $('#loading').waitFor({ state: 'detached' })
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('skyorigin.home.pq1')))
  const capture = async (label) => {
    await page.mouse.move(1, 1)
    await page.waitForTimeout(220)
    await page.screenshot({ path: '.cache/net-' + label + '.jpg', quality: 88 })
    if (game && (await $('#dialog').isVisible())) {
      assert.ok(await $('.pane').evaluate((el) => el.scrollWidth <= el.clientWidth + 2), 'overflow ' + label)
    }
  }
  const net = async () => {
    await click('journal')
    await click('dock')
    await click('net:chart')
    await wait('net:settings')
  }
  const lines = () => page.evaluate(() => window.transcript)
  const close = () => click('close')
  const text = () => $('.pane').innerText()
  const input = async (code) => {
    await click('net:import')
    await $('#incoming').fill(code)
    await click('net:inspect')
    await click('net:confirm')
  }
  const code = () => $('#outgoing').inputValue()
  const nav = async () => {
    await page.goto(preview ? url : pathToFileURL(resolve(url)).href)
    if (game) await settle()
  }
  await nav()
  if (!game) return { page, $, capture, lines, nav }
  await click('profile')
  await $('#islandName').fill(name)
  await click('rename')
  const id = (await saved()).id
  const book = async (title, body, shared) => {
    await click('library')
    await click('write')
    await $('#title').fill(title)
    await $('#body').fill(body)
    if (shared) await $('#public').check()
    await click('saveNote:')
    await close()
  }
  const publish = async () => {
    await click('net:settings')
    await click('net:mode:open')
    await click('net:chart')
  }
  return {
    page,
    $,
    action,
    click,
    wait,
    settle,
    saved,
    capture,
    net,
    lines,
    close,
    text,
    input,
    code,
    id,
    book,
    publish,
    nav,
  }
}
export async function pair(a, b) {
  await a.click('net:offer')
  const offer = await a.code()
  await b.input(offer)
  const answer = await b.code()
  await a.input(answer)
  try {
    await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
  } catch (e) {
    for (const p of [a, b])
      console.error(
        await p.page.evaluate(async () => {
          const pc = window.rtc.at(-1)
          if (!pc) return 'no RTCPeerConnection'
          const state = [pc.connectionState, pc.iceConnectionState, pc.signalingState]
          const stats = await pc.getStats()
          for (const entry of stats.values()) {
            if (entry.type.endsWith('-candidate'))
              state.push([
                entry.type,
                entry.protocol,
                entry.candidateType,
                entry.address?.endsWith('.local') ? 'mdns' : 'host',
              ])
            if (entry.type === 'candidate-pair')
              state.push([entry.type, entry.state, entry.requestsSent, entry.responsesReceived])
          }
          return state
        }),
      )
    throw e
  }
  for (const player of [a, b]) {
    const wire = await player.page.evaluate(() => window.wireStats)
    assert.ok(wire.hello > 0 && wire.sealed >= wire.hello, 'No successful binary channel proof')
    assert.deepEqual(
      await player.page.evaluate(() => window.servers.every((list) => list.length === 0)),
      true,
    )
    assert.deepEqual(
      (await player.lines()).slice(0, 2).map((l) => l.type),
      ['hello', 'proof'],
    )
  }
}
export async function reviewImage(p, keep = false) {
  const peek = p.$('[data-do^="net:review:"][data-do$=":peek"]')
  await peek.waitFor()
  assert.equal(await p.$('.fullphoto').count(), 0)
  await peek.click()
  await p.$('.fullphoto').waitFor()
  if (keep) await p.$('[data-do^="net:review:"][data-do$=":keep"]').click()
}
export async function finish() {
  await Promise.all(browsers.map((browser) => browser.close()))
  assert.deepEqual(failures, [])
}
