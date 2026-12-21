import { createInterface } from 'node:readline'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { openPlayer } from './wan-client.mjs'
import { startTurn } from '../scripts/turn-process.mjs'

const flags = process.argv.slice(2)
const enabled = flags.includes('--allow-public')
const secondary = flags.includes('--peer')
const split = flags.includes('--wsl')
const mappedOnly = flags.includes('--mapped-only')
const oneRelay = flags.includes('--nos-only')
const reverse = flags.includes('--reverse')
const useTurn = flags.includes('--turn') || flags.includes('--turn-tcp')
const transport = flags.includes('--turn-tcp') ? 'tcp' : 'udp'
const redact = (e) => {
  const s = e instanceof Error ? e.message : ''
  if (e?.name === 'TimeoutError' || s === 'timeout') return 'timeout'
  if (
    [
      'ICE closed before verification',
      'conditions not met',
      'Worker ended',
      'missing browser library',
      'browser unavailable',
      'unexpected socket',
    ].includes(s)
  )
    return s
  if (s.includes('shared libraries')) return 'missing browser library'
  if (s.includes('executable')) return 'browser unavailable'
  if (s.includes('Execution context')) return 'context lost'
  return 'test could not proceed'
}
async function respond() {
  let player
  try {
    const messages = createInterface({ input: process.stdin, crlfDelay: Infinity })
    for await (const line of messages) {
      const { op, argument } = JSON.parse(line)
      try {
        if (op === 'ready')
          player = await openPlayer({
            executablePath: process.env.SKY_LINUX_CHROME,
            mappedOnly,
            oneRelay,
            turn: argument,
          })
        const data = await player.dispatch(op, argument)
        process.stdout.write(JSON.stringify({ ok: true, data }) + '\n')
      } catch (e) {
        process.stdout.write(JSON.stringify({ ok: false, error: redact(e) }) + '\n')
      }
      if (op === 'exit') break
    }
  } finally {
    await player?.close()
  }
}
function linuxPlayer() {
  const distro = process.env.SKY_WSL_DISTRO ?? 'Ubuntu-26.04'
  const node = process.env.SKY_LINUX_NODE ?? 'node'
  const chrome = process.env.SKY_LINUX_CHROME
  if (!/^[\w.-]+$/.test(distro)) throw Error('Invalid WSL distribution')
  const proc = spawn(
    'wsl.exe',
    [
      '--distribution',
      distro,
      '--exec',
      'env',
      ...(chrome ? ['SKY_LINUX_CHROME=' + chrome] : []),
      node,
      'tests/wan.mjs',
      '--allow-public',
      '--peer',
      ...(mappedOnly ? ['--mapped-only'] : []),
      ...(oneRelay ? ['--nos-only'] : []),
    ],
    { windowsHide: true, stdio: 'pipe' },
  )
  proc.stderr.resume()
  const responses = createInterface({ input: proc.stdout, crlfDelay: Infinity })
  let busy
  function fail() {
    if (busy) {
      clearTimeout(busy.timer)
      busy.reject(Error('Worker ended'))
      busy = undefined
    }
  }
  proc.on('error', fail)
  proc.on('exit', fail)
  proc.stdin.on('error', fail)
  responses.on('line', (line) => {
    if (!busy) return
    let reply
    try {
      reply = JSON.parse(line)
    } catch {
      return
    }
    clearTimeout(busy.timer)
    if (reply.ok) busy.resolve(reply.data)
    else busy.reject(Error(reply.error))
    busy = undefined
  })
  const dispatch = (op, argument) =>
    new Promise((resolve, reject) => {
      if (busy || proc.exitCode !== null) return reject(Error('Worker not ready'))
      busy = { resolve, reject, timer: setTimeout(fail, op === 'ready' ? 150000 : 62000) }
      proc.stdin.write(JSON.stringify({ op, argument }) + '\n')
    })
  return {
    dispatch,
    async close() {
      try {
        if (!busy && proc.exitCode === null) await dispatch('exit')
      } catch {
      } finally {
        proc.stdin.end()
        responses.close()
      }
    },
  }
}
async function run() {
  const opens = []
  let server
  const started = Date.now()
  let step = 'start',
    result = 'failed',
    pathChecked = false
  const stage = (text) => {
    step = text
    console.log('step', step, Date.now() - started, 'ms elapsed')
  }
  const both = async (...requests) => {
    const replies = await Promise.allSettled(requests)
    for (const item of replies) if (item.status === 'rejected') throw item.reason
    return replies.map((item) => item.value)
  }
  const check = (ok) => {
    if (!ok) throw Error('conditions not met')
  }
  try {
    if (useTurn) {
      stage('start private TURN ' + transport)
      server = await startTurn({
        distro: split ? (process.env.SKY_WSL_DISTRO ?? 'Ubuntu-26.04') : undefined,
        transport,
      })
    }
    const turn = server?.profile
    const b = split ? linuxPlayer() : await openPlayer({ channel: 'msedge', mappedOnly, oneRelay, turn })
    opens.push(b)
    const peer = await b.dispatch('ready', turn)
    const a = await openPlayer({ channel: 'chrome', mappedOnly, oneRelay, turn })
    opens.push(a)
    const controller = await a.dispatch('ready')
    const [A, B] = reverse ? [b.dispatch, a.dispatch] : [a.dispatch, b.dispatch]
    const [left, right] = reverse ? [peer, controller] : [controller, peer]
    check(left.hash === right.hash && left.id !== right.id)
    console.log(
      'Two isolated profiles, matching builds:',
      left.platform,
      left.version,
      right.platform,
      right.version,
    )
    stage('invite')
    const code = await A('start')
    await B('start', code)
    stage('discover')
    const [markA, markB] = await both(A('seen'), B('seen'))
    check(markA && markB && markA !== markB)
    stage('request')
    await A('request', { id: right.id, tag: markB })
    check(await B('incoming', { id: left.id, tag: markA }))
    for (const client of [A, B]) check((await client('info')).rtc === 0)
    if (server) check((await server.stats()).created === 0)
    stage('accept')
    await B('accept')
    stage('verify')
    await both(A('connected', right.id), B('connected', left.id))
    for (const client of [A, B]) {
      const before = await client('info')
      check(before.rtc === 1 && before.messages.join(',') === 'hello,proof')
      if (useTurn)
        check(
          before.local.length > 0 &&
            before.remote.length > 0 &&
            [...before.local, ...before.remote].every((t) => t === 'relay'),
        )
      if (mappedOnly)
        check(
          before.local.length > 0 &&
            before.remote.length > 0 &&
            [...before.local, ...before.remote].every((t) => t === 'srflx'),
        )
    }
    const baseline = await server?.stats()
    if (baseline) check(baseline.active >= 2 && baseline.packets > 0)
    stage('visit')
    await A('visit', right.id)
    await B('admit', left.id)
    await A('enter', right.id)
    stage('path')
    const salt = randomBytes(24).toString('hex')
    const paths = await both(A('pair', salt), B('pair', salt))
    check(paths.every(Boolean))
    pathChecked = true
    const [aKeys, bKeys] = paths.map((p) => p.compare)
    const observed =
      !aKeys.length || !bKeys.length
        ? 'unavailable'
        : aKeys.some((k) => bKeys.includes(k))
          ? 'shared'
          : 'distinct'
    if (!server) console.log('STUN address comparison:', observed)
    for (const { compare, ...p } of paths) {
      console.log('Selected route:', p)
      check(p.state === 'succeeded' && p.sent > 0 && p.received > 0)
      if (server) check(p.local === 'relay' && p.remote === 'relay' && p.relayProtocol === transport)
    }
    const visitor = await A('info'),
      owner = await B('info')
    check(
      ['request', 'move', 'leave'].every((type) => visitor.messages.includes(type)) &&
        owner.messages.includes('part'),
    )
    for (const side of [visitor, owner]) {
      check(side.issues.length === 0)
      check(Object.values(side.sockets).some((s) => s.subscribed > 0 && s.events > 0 && s.sent > 0))
    }
    if (server) {
      const after = await server.stats()
      console.log(
        'TURN allocations and traffic',
        after,
        'during visit',
        after.bytes - baseline.bytes,
        'bytes',
      )
      check(after.active >= 2 && after.bytes > baseline.bytes && after.packets > baseline.packets)
    }
    stage('complete')
    result = 'passed'
  } catch (e) {
    console.log('Stopped at', step, redact(e), Date.now() - started)
    process.exitCode = 1
  } finally {
    if (!server && !pathChecked && step === 'verify' && opens.length === 2) {
      try {
        const salt = randomBytes(24).toString('hex')
        const paths = await Promise.all(opens.map((p) => p.dispatch('pair', salt)))
        if (paths.every(Boolean)) {
          const [left, right] = paths.map((p) => p.compare)
          console.log(
            'STUN on failure:',
            !left.length || !right.length
              ? 'unavailable'
              : left.some((a) => right.includes(a))
                ? 'shared'
                : 'distinct',
            paths.map((p) => p.mappedScopes),
          )
        }
      } catch {}
    }
    for (const p of opens) {
      try {
        console.log(
          'Summary',
          p === opens[0] ? (split ? 'Linux' : 'Edge') : 'Windows Chrome',
          JSON.stringify(await p.dispatch('info')),
        )
      } catch {}
    }
    if (server && result === 'failed')
      try {
        console.log('TURN counters', await server.stats())
      } catch {}
    await Promise.allSettled(opens.map((p) => p.close()))
    await server?.close()
    console.log(
      'Mode:',
      useTurn
        ? 'game TURN-only (' + transport + ')'
        : mappedOnly
          ? 'test-only mapped candidates'
          : 'unchanged game networking',
    )
    console.log(
      'Public discovery, WebRTC authentication and authorised visit:',
      result,
      split ? 'Windows + WSL' : 'same-host control',
    )
    console.log('This test does not certify independent physical networks.')
  }
}
if (!enabled) {
  console.error(
    'Offline by default. Public signaling requires --allow-public. Optional: --wsl --nos-only --turn or --turn-tcp.',
  )
  process.exitCode = 2
} else if (
  (mappedOnly && useTurn) ||
  (flags.includes('--turn') && flags.includes('--turn-tcp')) ||
  flags.some(
    (f) =>
      ![
        '--allow-public',
        '--peer',
        '--wsl',
        '--mapped-only',
        '--nos-only',
        '--reverse',
        '--turn',
        '--turn-tcp',
      ].includes(f),
  )
) {
  console.error('Unknown option. No public test started.')
  process.exitCode = 2
} else if (secondary) await respond()
else await run()
