import { chromium } from 'playwright-core'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'

const approved = ['wss://relay.damus.io/', 'wss://nos.lol/']
const valid = (s) => typeof s === 'string' && /^[\w-]{1,90}$/.test(s)
const game = new URL('../dist/index.html', import.meta.url)
const fingerprint = async () =>
  createHash('sha256')
    .update(await readFile(game))
    .digest('hex')

// Only the two independent disposable profiles communicate, no saved player data.
export async function openPlayer(options) {
  const { channel, executablePath, mappedOnly, oneRelay, turn, lab } = options
  if (lab && (!/^wss:\/\/192\.0\.2\.1:\d+\/$/.test(lab.url) || !lab.pin || mappedOnly || oneRelay))
    throw Error('Unknown isolated test endpoint')
  const endpoints = lab ? [lab.url] : oneRelay ? [approved[1]] : approved
  const browser = await chromium.launch({
    headless: true,
    ...(lab ? { args: ['--ignore-certificate-errors-spki-list=' + lab.pin] } : {}),
    ...(executablePath ? { executablePath } : { channel }),
  })
  try {
    const p = await browser.newPage({ viewport: { width: 1280, height: 780 } })
    p.setDefaultTimeout(11000)
    const issues = []
    p.on('pageerror', () => issues.push('pageerror'))
    const sockets = {}
    p.on('websocket', (ws) => {
      const u = ws.url()
      if (!endpoints.includes(u)) {
        issues.push('unexpected socket')
        return
      }
      const s = (sockets[new URL(u).hostname] ??= {
        sent: 0,
        events: 0,
        subscribed: 0,
        ok: 0,
        refused: 0,
        reasons: [],
        closed: 0,
        errors: 0,
      })
      ws.on('socketerror', () => s.errors++)
      ws.on('close', () => s.closed++)
      ws.on('framesent', ({ payload }) => {
        try {
          if (turn && [turn.username, turn.credential, ...turn.urls].some((v) => String(payload).includes(v)))
            issues.push('unexpected access data')
          if (JSON.parse(payload)[0] === 'EVENT') s.sent++
        } catch {
          issues.push('frame')
        }
      })
      ws.on('framereceived', ({ payload }) => {
        try {
          const [op, , data, description] = JSON.parse(payload)
          if (op === 'OK' && data === false && s.reasons.length < 4) {
            const why = String(description)
            const reason =
              /^(blocked|duplicate|rate-limited|pow|invalid|error|restricted|auth-required|mute|unsupported):/i.exec(
                why,
              )?.[1]
            s.reasons.push(
              reason ??
                (/rate.limit|too many/i.test(why)
                  ? 'rate-limited'
                  : /unsupported|kind/i.test(why)
                    ? 'unsupported'
                    : 'unclassified'),
            )
          }
          if (op === 'EOSE') s.subscribed++
          if (op === 'OK') data === true ? s.ok++ : s.refused++
          if (op === 'EVENT') s.events++
          if (op === 'AUTH' || op === 'CLOSED' || op === 'NOTICE') s.refused++
        } catch {
          issues.push('frame')
        }
      })
    })
    await p.route(/^https?:/, (route) => {
      issues.push('unexpected http')
      return route.abort()
    })
    await p.addInitScript(
      ({ mappedOnly, nodes, turnURLs, isolated }) => {
        const WS = window.WebSocket
        window.WebSocket = class extends WS {
          constructor(url, ...rest) {
            if (!nodes.includes(String(url))) throw Error('unexpected socket')
            super(url, ...rest)
          }
        }
        const PC = window.RTCPeerConnection
        const log = (window.wanTest = {
          rtc: [],
          observed: [],
          sent: [],
          totalSent: 0,
          events: [],
          errors: [],
          start: 0,
        })
        window.RTCPeerConnection = class extends PC {
          close() {
            log.events.push([Math.round(performance.now() - log.start), 'close/' + this.iceGatheringState])
            super.close()
          }
          async setRemoteDescription(description) {
            await super.setRemoteDescription(description)
            log.events.push([Math.round(performance.now() - log.start), 'received-' + description.type])
          }
          async setLocalDescription(description) {
            await super.setLocalDescription(description)
            log.events.push([Math.round(performance.now() - log.start), 'local-' + description.type])
          }
          // Diagnostic run only. Withhold host candidates before the game's own signature.
          // Keep real ICE, sockets, SDP verification, the encrypted relay and game traffic intact.
          get localDescription() {
            const desc = super.localDescription
            if (!mappedOnly || !desc) return desc
            const sdp = desc.sdp
              .split('\r\n')
              .filter((line) => !line.startsWith('a=candidate:') || / typ srflx\b/.test(line))
              .join('\r\n')
            return new RTCSessionDescription({ type: desc.type, sdp })
          }
          constructor(cfg) {
            if (cfg?.iceServers?.length !== (isolated && !turnURLs ? 0 : 1))
              throw Error('ICE services mismatch')
            if (turnURLs) {
              if (
                cfg.iceTransportPolicy !== (isolated ? 'all' : 'relay') ||
                JSON.stringify(cfg.iceServers[0].urls) !== JSON.stringify(turnURLs)
              )
                throw Error('TURN policy mismatch')
            } else if (!isolated && cfg.iceServers[0].urls !== 'stun:stun.cloudflare.com:3478')
              throw Error('STUN option mismatch')
            super(cfg)
            log.start = performance.now()
            log.rtc.push(this)
            this.addEventListener('icecandidate', ({ candidate: c }) => {
              if (c) log.observed.push(c.type)
            })
            this.addEventListener('icecandidateerror', (e) => log.errors.push(e.errorCode))
            for (const event of [
              'icegatheringstatechange',
              'iceconnectionstatechange',
              'connectionstatechange',
            ])
              this.addEventListener(event, () =>
                log.events.push([
                  Math.round(performance.now() - log.start),
                  event === 'icegatheringstatechange'
                    ? this.iceGatheringState
                    : event === 'iceconnectionstatechange'
                      ? this.iceConnectionState
                      : this.connectionState,
                ]),
              )
          }
        }
        const logical = (m) => {
          if (['hello', 'proof', 'visit/1'].includes(m.type))
            log.sent.push(m.type === 'visit/1' ? m.op : m.type)
        }
        const prefix = 'SkyOrigin/0.2/data\n'
        const encode = TextEncoder.prototype.encode
        TextEncoder.prototype.encode = function (text) {
          if (typeof text === 'string' && text.startsWith(prefix))
            logical(JSON.parse(text.slice(prefix.length)))
          return encode.call(this, text)
        }
        const orig = RTCDataChannel.prototype.send
        RTCDataChannel.prototype.send = function (raw) {
          log.totalSent++
          if (typeof raw === 'string') {
            const m = JSON.parse(raw)
            if (m.type !== 'hello' || !m.exchange) throw Error('Unexpected unsealed message')
            logical(m)
          } else if (!ArrayBuffer.isView(raw) || raw[0] !== 2) throw Error('Unexpected wire record')
          return orig.call(this, raw)
        }
      },
      { mappedOnly, nodes: endpoints, turnURLs: turn?.urls, isolated: !!lab },
    )
    const button = (id) => p.locator('[data-do=' + JSON.stringify(id) + ']:visible').last()
    const click = (id) => button(id).click()
    const status = async () =>
      p.evaluate(() => {
        const log = window.wanTest
        const pc = log.rtc.at(-1)
        const types = (desc) =>
          desc ? [...desc.sdp.matchAll(/ typ (host|srflx|prflx|relay)\b/g)].map((m) => m[1]) : []
        const message = document.querySelector('.pane')?.innerText ?? ''
        const stage =
          [
            '无法核对连接信息',
            '直连未成功',
            'TURN 连接失败',
            '连接未成功',
            'TURN 配置已过期',
            '对方取消了',
            '未通过',
            '超时',
            '无法发出',
            '发送应答失败',
            '已核验身份',
            '申请登岛',
          ].find((s) => message.includes(s)) ?? ''
        return {
          stage,
          rtc: log.rtc.length,
          gathered: log.observed.slice(0, 12),
          local: types(pc?.localDescription),
          remote: types(pc?.remoteDescription),
          state: pc?.connectionState ?? 'none',
          events: log.events.slice(-15),
          errors: log.errors.slice(-10),
          messages: log.sent.slice(0, 16),
          totalSent: log.totalSent,
        }
      })
    const id = async () => p.evaluate(() => JSON.parse(localStorage.getItem('skyorigin.home.pq1')).id)
    const info = async () => ({ sockets, issues, ...(await status()) })
    await p.goto(game.href)
    await p.locator('#loading').waitFor({ state: 'detached' })
    const localId = await id()
    if (!valid(localId)) throw Error('No temporary identity')
    for (const cmd of ['journal', 'dock', 'find:home', 'find:public']) await click(cmd)
    const byPrefix = (key) => p.locator('[data-do^="find:' + key + ':"]:visible')
    const pair = async (secret) =>
      p.evaluate(async (token) => {
        const pc = window.wanTest.rtc.at(-1)
        if (!pc) return null
        const stats = await pc.getStats()
        let selected
        for (const t of stats.values())
          if (t.type === 'transport' && t.selectedCandidatePairId)
            selected = stats.get(t.selectedCandidatePairId)
        if (!selected) selected = {}
        const a = stats.get(selected.localCandidateId),
          b = stats.get(selected.remoteCandidateId)
        const fingerprint = async (address) =>
          Array.from(
            new Uint8Array(
              await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token + '/' + address)),
            ),
          ).join('.')
        const addr = [
          ...new Set(
            [
              ...(pc.localDescription?.sdp ?? '').matchAll(
                /^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ srflx\b/gm,
              ),
            ].map((m) => m[1]),
          ),
        ]
        const space = (ip) =>
          !ip || ip.endsWith('.local')
            ? 'hidden'
            : /^(?:10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|198\.1[89]\.|(?:fc|fd|fe80:)|::1)/i.test(
                  ip,
                )
              ? 'non-public'
              : 'other'
        return {
          local: a?.candidateType,
          remote: b?.candidateType,
          remoteScope: space(b?.address),
          mappedScopes: addr.map(space),
          protocol: b?.protocol ?? a?.protocol,
          relayProtocol: a?.relayProtocol,
          state: selected.state,
          sent: selected.bytesSent,
          received: selected.bytesReceived,
          compare: await Promise.all(addr.map(fingerprint)),
        }
      }, secret)
    return {
      async dispatch(action, arg) {
        if (lab && action.startsWith('harbor-')) {
          const { isolatedHarbor } = await import('./isolated-harbor.mjs')
          return isolatedHarbor(p, action, arg)
        }
        switch (action) {
          case 'ready':
            return {
              id: localId,
              version: browser.version(),
              hash: await fingerprint(),
              platform: process.platform,
            }
          case 'start': {
            const op = arg ? 'join' : 'new'
            await click('find:' + op)
            const urls = (await p.locator('#find-urls').inputValue()).trim().split(/\s+/)
            if (urls.length !== 2 || urls.some((url) => !approved.includes(url)))
              throw Error('Wrong public endpoints')
            if (oneRelay || lab) await p.locator('#find-urls').fill(endpoints[0])
            if (arg) {
              if (!valid(arg) || arg.length !== 43) throw Error('Invalid code')
              await p.locator('#find-code').fill(arg)
            }
            if (turn) {
              await p.locator('#find-turn-mode').selectOption(lab ? 'turn' : 'turn-only')
              await p.locator('#find-turn-profile').fill(JSON.stringify(turn))
            } else if (!lab) await p.locator('#find-stun').check()
            await click('find:start:' + op)
            await button('find:stop').waitFor()
            return arg ? true : p.locator('#outgoing').inputValue()
          }
          case 'seen': {
            await byPrefix('ask').waitFor({ timeout: 42000 })
            return (await p.locator('.find-mark').innerText()).match(/[\w-]{8}…[\w-]{4}/)?.[0]
          }
          case 'request':
            await byPrefix('ask')
              .filter({ hasText: arg.id.slice(0, 6) })
              .filter({ hasText: arg.tag })
              .click()
            return true
          case 'incoming': {
            await byPrefix('yes').waitFor({ timeout: 18000 })
            const m = await p.locator('.knock').innerText()
            return m.includes(arg.id.slice(0, 6)) && m.includes(arg.tag)
          }
          case 'accept':
            await byPrefix('yes').click()
            return true
          case 'connected': {
            if (!valid(arg)) throw Error('Identity unavailable')
            await p.waitForFunction(
              (id) =>
                window.wanTest.rtc.some((pc) => pc.connectionState === 'closed') ||
                document.querySelector('[data-do="net:peer:' + id + '"]')?.getClientRects().length,
              arg,
              { timeout: 50000 },
            )
            if (!(await button('net:peer:' + arg).isVisible())) throw Error('ICE closed before verification')
            return true
          }
          case 'visit':
            await click('net:peer:' + arg)
            await click('net:request:' + arg)
            return true
          case 'admit':
            await p.getByText('有人申请登岛', { exact: false }).first().waitFor()
            await click('net:peer:' + arg)
            await click('net:allow:' + arg)
            return true
          case 'enter':
            await click('net:enter:' + arg)
            await button('net:back').waitFor()
            await click('net:back')
            return true
          case 'pair':
            return pair(arg)
          case 'info':
            return info()
          case 'exit':
            await browser.close()
            return true
          default:
            throw Error('Unknown test operation')
        }
      },
      close: () => browser.close(),
    }
  } catch (e) {
    await browser.close()
    throw e
  }
}
