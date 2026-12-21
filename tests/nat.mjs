import assert from 'node:assert/strict'
import { mappings } from './nat-fixture.mjs'

const act = (p, cmd) => p.$('[data-do^="find:' + cmd + ':"]:visible')
const wait = (p, s) => p.page.getByText(s, { exact: false }).first().waitFor()

async function setup(p, relay, url, optIn) {
  await p.nav()
  // Redirect only the game's explicit STUN configuration. No packets reach the
  // public endpoint. Hide host candidates before the game signs its one-shot SDP.
  await p.page.evaluate((local) => {
    const PC = window.RTCPeerConnection
    window.RTCPeerConnection = class extends PC {
      constructor(config) {
        const servers = config.iceServers
        if (servers.length && (servers.length !== 1 || servers[0].urls !== 'stun:stun.cloudflare.com:3478'))
          throw Error('unexpected STUN service')
        super({ iceServers: servers.length ? [{ urls: local }] : [] })
      }
      get localDescription() {
        const s = super.localDescription
        if (!s || !this.getConfiguration().iceServers.length) return s
        return new RTCSessionDescription({
          type: s.type,
          sdp: s.sdp
            .split('\r\n')
            .filter((l) => !l.startsWith('a=candidate:') || l.includes(' typ srflx '))
            .join('\r\n'),
        })
      }
    }
  }, url)
  await p.net()
  for (const cmd of ['find:home', 'find:public', 'find:friends']) await p.click(cmd)
  await p.$('#find-urls').fill(relay)
  if (optIn) await p.$('#find-stun').check()
  await p.click('find:start:friends')
  await p.wait('find:stop')
}
async function checkSDP(p, enabled) {
  const facts = await p.page.evaluate(() => {
    const pc = window.rtc[0]
    const types = (s) => [...(s?.sdp ?? '').matchAll(/^a=candidate:.*\styp (\w+)/gm)].map((m) => m[1])
    return {
      servers: window.servers.map((xs) => xs.length),
      local: types(pc.localDescription),
      remote: types(pc.remoteDescription),
    }
  })
  assert.deepEqual(facts.servers, [enabled ? 1 : 0])
  for (const kinds of [facts.local, facts.remote]) {
    assert.ok(kinds.length > 0)
    assert.ok(kinds.every((kind) => kind === (enabled ? 'srflx' : 'host')))
  }
}
async function scenario(a, b, relay, mode) {
  const enabled = mode !== 'one',
    blocked = mode === 'blocked'
  const lab = await mappings(blocked)
  try {
    await Promise.all([setup(a, relay, lab.urls[0], true), setup(b, relay, lab.urls[1], enabled)])
    await Promise.all([act(a, 'ask').waitFor(), act(b, 'ask').waitFor()])
    await act(a, 'ask').click()
    await act(b, 'yes').waitFor()
    for (const p of [a, b]) assert.deepEqual(await p.page.evaluate(() => window.servers), [])
    assert.ok(lab.counts().every((c) => c.requests === 0))
    await act(b, 'yes').click()
    if (blocked) {
      await Promise.all(
        [a, b].map((p) =>
          p.page.waitForFunction(() => window.rtc[0]?.connectionState === 'closed', null, { timeout: 42000 }),
        ),
      )
      assert.ok(lab.counts().every((c) => c.requests > 0 && c.dropped > 0 && c.forwarded === 0))
      for (const p of [a, b]) {
        await checkSDP(p, true)
        assert.deepEqual(await p.lines(), [])
        await p.click('net:chart')
        await p.click('net:metrics')
        await wait(p, '本机有 · 对方有')
        assert.ok((await p.text()).includes('0 座直连'))
      }
      assert.ok((await Promise.all([a.text(), b.text()])).some((t) => t.includes('直连未打通')))
      await b.capture('nat-blocked')
    } else {
      await Promise.all([a.wait('net:peer:' + b.id), b.wait('net:peer:' + a.id)])
      for (const p of [a, b]) {
        await checkSDP(p, enabled)
        assert.deepEqual(
          (await p.lines()).map((m) => m.type),
          ['hello', 'proof'],
        )
        await p.click('find:stop')
      }
      if (enabled) {
        const before = lab.counts()
        assert.ok(before.every((c) => c.requests > 0 && c.forwarded > 0))
        await a.click('net:peer:' + b.id)
        await a.click('net:request:' + b.id)
        await wait(b, '有人申请登岛')
        await b.click('net:peer:' + a.id)
        await b.click('net:allow:' + a.id)
        await a.click('net:enter:' + b.id)
        await a.wait('net:back')
        await a.click('net:back')
        assert.ok((await b.lines()).some((m) => m.op === 'part'))
        assert.ok((await a.lines()).some((m) => m.op === 'leave'))
        assert.ok(lab.counts().every((c, i) => c.forwarded > before[i].forwarded))
        await b.click('net:metrics')
        await wait(b, '本机有 · 对方有')
        await wait(b, '建连路径')
        const report = JSON.parse(
          decodeURIComponent((await b.$('#diagnostics').getAttribute('href')).split(',')[1]),
        )
        assert.equal(report.mode, 'opt-in')
        assert.equal(report.direct[0].stage, 'connected')
        assert.ok(!/127\.0\.0\.|srflx|prflx|a=candidate:/.test(JSON.stringify(report)))
        await b.capture('nat-mapped')
      } else assert.ok(lab.counts().every((c) => !c.requests && !c.forwarded))
    }
    console.log('Local UDP mapping fixture', mode, lab.counts())
  } finally {
    lab.close()
  }
}
export async function checkMappings(a, b, relay) {
  assert.match(relay, /^wss:\/\/127\.0\.0\.1:\d+\/$/)
  for (const mode of ['one', 'mapped', 'blocked']) await scenario(a, b, relay, mode)
}
