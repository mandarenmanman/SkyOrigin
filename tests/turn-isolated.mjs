// Offline, rootless Linux test. Both clients reach the hub over independent veth
// links. Their gateway has no upstream route. Peer networks are explicitly unreachable.
// Only the outer launcher runs in the ordinary network namespace.
import { quantile } from './latency.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { readFileSync, readlinkSync } from 'node:fs'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'
import { startTurn } from '../scripts/turn-process.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const program = 'tests/turn-isolated.mjs'
const hub = '192.0.2.1'
const subnet = (i) => '10.77.' + i + '.'
const ip = (...args) => execFileSync('ip', args, { encoding: 'utf8', timeout: 5000 }).trim()
function freshNetwork() {
  assert.equal(process.platform, 'linux')
  assert.match(readFileSync('/proc/self/uid_map', 'utf8'), /^\s*0\s+[1-9]\d*\s+1\s*$/)
  const links = JSON.parse(ip('-j', 'link', 'show'))
  assert.deepEqual(
    links.map((v) => v.ifname),
    ['lo'],
  )
  assert.ok(!links[0].flags.includes('UP'))
  assert.equal(ip('route', 'show'), '')
  ip('link', 'set', 'lo', 'up')
  return readlinkSync('/proc/self/ns/net')
}
function run() {
  const windows = process.platform === 'win32'
  const distro = process.env.SKY_WSL_DISTRO ?? 'Ubuntu-26.04'
  if (windows) assert.match(distro, /^[\w.-]+$/)
  const node = windows ? (process.env.SKY_LINUX_NODE ?? 'node') : process.execPath
  const env = windows
    ? [
        '--distribution',
        distro,
        '--exec',
        'env',
        'SKY_LINUX_CHROME=' + (process.env.SKY_LINUX_CHROME ?? ''),
        'SKY_TEST_TURN=./.cache/skyorigin-turn-linux',
        'unshare',
      ]
    : []
  const result = spawnSync(
    windows ? 'wsl.exe' : 'unshare',
    [
      ...env,
      '--user',
      '--map-root-user',
      '--net',
      '--',
      node,
      '--experimental-strip-types',
      program,
      '--hub',
    ],
    { cwd: root, stdio: 'inherit', windowsHide: true },
  )
  if (result.error) throw result.error
  process.exitCode = result.status ?? 1
}

async function island() {
  assert.ok(process.send)
  const ns = freshNetwork()
  const { openPlayer } = await import('./wan-client.mjs')
  let player
  process.once('disconnect', () => void player?.close())
  process.on('message', async ({ op, data }) => {
    try {
      let answer
      if (op === 'route') {
        const i = data
        assert.ok(i === 1 || i === 2)
        const name = 'island' + i
        ip('addr', 'add', subnet(i) + '2/30', 'dev', name)
        ip('link', 'set', name, 'up')
        // Chrome needs a default interface to gather host candidates. Both
        // gateways terminate inside the hub, which has no upstream network.
        ip('route', 'add', 'unreachable', subnet(3 - i) + '0/30')
        ip('route', 'add', 'default', 'via', subnet(i) + '1', 'dev', name)
        assert.ok(ip('route', 'get', hub).includes('dev ' + name))
        assert.ok(ip('route', 'show', 'default').includes(subnet(i) + '1'))
        const route = spawnSync('ip', ['route', 'get', subnet(3 - i) + '2'], {
          encoding: 'utf8',
          env: { ...process.env, LC_ALL: 'C' },
        })
        assert.notEqual(route.status, 0)
        assert.match(route.stderr, /unreachable|no route/i)
        answer = true
      } else if (op === 'open') {
        player = await openPlayer({
          channel: 'chrome',
          executablePath: process.env.SKY_LINUX_CHROME,
          lab: data.lab,
          turn: data.profile,
        })
        answer = await player.dispatch('ready')
      } else if (op === 'close') {
        await player?.close()
        player = undefined
        answer = true
      } else {
        try {
          answer = await player.dispatch(op, data)
        } catch (e) {
          if (op !== 'connected' || e.message !== 'ICE closed before verification') throw e
          answer = false
        }
      }
      process.send({ answer })
    } catch (e) {
      // Never send raw call arguments or browser error strings containing a profile.
      console.error('Isolated browser check failed at', op, e.name, e.code ?? '')
      process.send({ failed: true })
    }
  })
  process.send({ answer: ns })
}
function launchIsland() {
  const child = spawn(
    'unshare',
    ['--net', '--', process.execPath, '--experimental-strip-types', program, '--island'],
    { cwd: root, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] },
  )
  let active
  const reject = () => active?.reject(Error('Isolated client exited'))
  child.on('error', reject)
  child.on('exit', reject)
  child.on('message', ({ answer, failed }) => {
    if (failed) active?.reject(Error('Browser step failed'))
    else active?.resolve(answer)
  })
  async function send(op, data) {
    assert.ok(!active, 'A browser step is still pending')
    if (!child.connected) throw Error('Isolated browser unavailable')
    let timer
    try {
      return await new Promise((resolve, reject) => {
        active = { resolve, reject }
        timer = setTimeout(() => reject(Error('Timed out: ' + (op ?? 'startup'))), 90000)
        if (op) child.send({ op, data })
      })
    } finally {
      clearTimeout(timer)
      active = undefined
    }
  }
  const ready = send()
  return {
    pid: child.pid,
    ready,
    send,
    async end() {
      if (!child.connected) return
      const exited = once(child, 'exit')
      child.disconnect()
      const timer = setTimeout(() => child.kill(), 5000)
      try {
        await exited
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

async function exercise(players, lab, transport) {
  const server = transport
    ? await startTurn({ isolated: true, executable: process.env.SKY_TEST_TURN, transport })
    : undefined
  const [a, b] = transport === 'tcp' ? [players[1].send, players[0].send] : players.map((p) => p.send)
  const both = (op, data) => Promise.all([a(op, data), b(op, data)])
  const info = () => both('info')
  let step = 'launch'
  try {
    const [x, y] = await both('open', { lab, profile: server?.profile })
    assert.ok(x.id !== y.id && x.hash === y.hash && x.platform === 'linux' && y.platform === 'linux')
    console.log('Isolated browsers', x.version, y.version, transport ?? 'direct control')
    step = 'discovery'
    await b('start', await a('start'))
    const [left, right] = await both('seen')
    assert.ok(left && right && left !== right)
    step = 'consent'
    await a('request', { id: y.id, tag: right })
    assert.ok(await b('incoming', { id: x.id, tag: left }))
    assert.ok((await info()).every((v) => v.rtc === 0))
    if (server) assert.equal((await server.stats()).created, 0)
    step = 'connect'
    const started = Date.now()
    await b('accept')
    const connected = await Promise.all([a('connected', y.id), b('connected', x.id)])
    const time = Date.now() - started
    const status = await info()
    for (const s of status) {
      assert.deepEqual(s.issues, [])
      assert.ok(s.rtc === 1 && s.local.includes('host') && s.remote.includes('host'))
      assert.ok(s.sockets[hub]?.subscribed > 0 && s.sockets[hub].events > 0)
    }
    if (!server) {
      assert.deepEqual(connected, [false, false])
      for (const s of status) {
        assert.equal(s.totalSent, 0)
        assert.ok([...s.local, ...s.remote].every((v) => v === 'host'))
      }
      console.log('Direct control: no route, both received host candidates, no game traffic.', time, 'ms')
      return
    }
    assert.deepEqual(connected, [true, true])
    for (const s of status) {
      assert.deepEqual(s.messages, ['hello', 'proof'])
      assert.equal(s.totalSent, 2)
      assert.ok(s.local.includes('relay') && s.remote.includes('relay'))
    }
    step = 'visit'
    const before = await server.stats()
    await a('visit', y.id)
    await b('admit', x.id)
    await a('enter', y.id)
    const paths = await both('pair', randomUUID())
    for (const p of paths) {
      assert.equal(p.state, 'succeeded')
      assert.deepEqual([p.local, p.remote, p.relayProtocol], ['relay', 'relay', transport])
      assert.ok(p.sent > 0 && p.received > 0)
    }
    const [visitor, owner] = await info()
    for (const side of [visitor, owner]) assert.deepEqual(side.issues, [])
    assert.ok(
      ['request', 'move', 'leave'].every((v) => visitor.messages.includes(v)) &&
        owner.messages.includes('part'),
    )
    const after = await server.stats()
    assert.ok(after.active >= 2 && after.bytes > before.bytes && after.packets > before.packets)
    console.log('Automatic relay after isolation', transport, {
      timeMs: time,
      selected: 'relay/relay',
      ...after,
      visitBytes: after.bytes - before.bytes,
    })
    step = 'harbor-chart'
    const [seller, buyer] = await both('harbor-chart')
    step = 'harbor-friend'
    await a('harbor-ask')
    await b('harbor-friend')
    step = 'harbor-load'
    await a('harbor-load', y.id)
    step = 'harbor-take'
    await b('harbor-take')
    step = 'harbor-paid'
    const [paid, received] = await both('harbor-paid')
    assert.equal(paid.receipt, received.receipt)
    assert.deepEqual(paid.stock, [seller[0] - 2, seller[1] + 1])
    assert.deepEqual(received.stock, [buyer[0] + 2, buyer[1] - 1])
    for (const p of await both('pair', randomUUID()))
      assert.deepEqual([p.local, p.remote, p.relayProtocol], ['relay', 'relay', transport])
    for (const client of await info()) assert.deepEqual(client.issues, [])
    step = 'harbor-latency'
    const rtt = await a('harbor-latency')
    assert.equal(rtt.length, 12)
    console.log(
      'Encrypted game echo ' + transport,
      JSON.stringify({ rtt, median: quantile(rtt, 0.5), p95: quantile(rtt, 0.95) }),
    )
    console.log(
      'Isolated harbor ' +
        transport +
        ': map, mutual friends, confirmed shipment, matching receipts and both stocks verified.',
    )
  } catch (e) {
    console.error('Failure at', step)
    if (step !== 'launch')
      for (const state of await Promise.allSettled([a('info'), b('info')]))
        if (state.status === 'fulfilled') {
          const { rtc, gathered, local, remote, events, errors, messages } = state.value
          console.error({ rtc, gathered, local, remote, events, errors, messages })
        }
    throw e
  } finally {
    await Promise.allSettled([a('close'), b('close')])
    await server?.close()
  }
}

async function network() {
  const ns = freshNetwork()
  ip('addr', 'add', hub + '/32', 'dev', 'lo')
  const players = [launchIsland(), launchIsland()]
  let f, signal
  try {
    const spaces = await Promise.all(players.map((p) => p.ready))
    assert.equal(new Set([ns, ...spaces]).size, 3)
    for (const [index, p] of players.entries()) {
      const i = index + 1,
        name = 'link' + i
      ip('link', 'add', name, 'type', 'veth', 'peer', 'name', 'island' + i, 'netns', String(p.pid))
      ip('addr', 'add', subnet(i) + '1/30', 'dev', name)
      ip('link', 'set', name, 'up')
      await p.send('route', i)
    }
    assert.equal(ip('route', 'show', 'default'), '')
    console.log(
      'Three private Linux network namespaces. The hub has no uplink and the islands cannot route to each other.',
    )
    const { fixture } = await import('./relay-fixture.mjs')
    const { signalNode } = await import('./nostr-fixture.mjs')
    f = await fixture()
    signal = await signalNode(f, [], undefined, hub)
    const lab = { url: signal.url, pin: f.pin }
    for (const transport of [null, 'udp', 'tcp']) await exercise(players, lab, transport)
  } finally {
    try {
      await Promise.all(players.map((p) => p.end()))
    } finally {
      await signal?.close()
      await f?.close()
    }
  }
}
if (!process.argv[2]) run()
else if (process.argv[2] === '--hub') await network()
else if (process.argv[2] === '--island') await island()
else throw Error('Unexpected arguments')
