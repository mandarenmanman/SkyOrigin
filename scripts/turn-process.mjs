import { spawn, execFileSync } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { isIPv4 } from 'node:net'
import { once } from 'node:events'

const cwd = fileURLToPath(new URL('../', import.meta.url))
export const binary = process.platform === 'win32' ? '.cache/skyorigin-turn.exe' : '.cache/skyorigin-turn'

// Limit the test controller to loopback, the WSL NAT guest or a virtual test network.
export async function startTurn({
  distro,
  transport = 'udp',
  lifetime = '30m',
  executable,
  isolated = false,
} = {}) {
  let cmd = executable ?? binary,
    prefix = [],
    host = '127.0.0.1'
  if (isolated) {
    if (process.platform !== 'linux' || distro) throw Error('Expected Linux network namespace')
    host = '192.0.2.1'
  }
  if (distro) {
    if (!/^[\w.-]+$/.test(distro)) throw Error('Unknown distribution')
    cmd = 'wsl.exe'
    prefix = ['--distribution', distro, '--exec']
    const wsl = (...args) =>
      execFileSync(cmd, [...prefix, ...args], {
        cwd,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 90000,
      }).trim()
    if (wsl('wslinfo', '--networking-mode') !== 'nat') throw Error('An isolated WSL NAT guest is required')
    host = wsl('ip', '-4', '-o', 'addr', 'show', 'dev', 'eth0', 'scope', 'global').match(
      /\binet ([\d.]+)\//,
    )?.[1]
    if (!host || !isIPv4(host) || !/^(?:172\.(?:1[6-9]|2\d|3[01])\.|10\.|192\.168\.)/.test(host))
      throw Error('Private guest not found')
    prefix.push(executable ?? './.cache/skyorigin-turn-linux')
  }
  const child = spawn(
    cmd,
    [...prefix, '-pipe', '-listen', host + ':0', '-transport', transport, '-lifetime', lifetime],
    {
      cwd,
      stdio: 'pipe',
      windowsHide: true,
    },
  )
  child.stderr.resume()
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })[Symbol.asyncIterator]()
  let ended = false
  const finish = () => {
    ended = true
  }
  child.on('error', finish)
  child.on('exit', finish)
  child.stdin.on('error', finish)
  async function next() {
    let id
    try {
      const result = await Promise.race([
        lines.next(),
        new Promise((_, reject) => {
          id = setTimeout(() => reject(Error('TURN helper timeout')), 15000)
        }),
      ])
      if (result.done) throw Error('TURN helper stopped; run npm run turn:build')
      return JSON.parse(result.value)
    } finally {
      clearTimeout(id)
    }
  }
  async function close() {
    if (ended) return
    const wait = once(child, 'exit').catch(() => {})
    child.stdin.end('stop\n')
    const timer = setTimeout(() => child.kill(), 4000)
    try {
      await wait
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    const profile = await next()
    if (
      !profile.credential ||
      !profile.urls?.length ||
      !profile.urls.every((u) => u.startsWith('turn:' + host + ':'))
    )
      throw Error('Invalid TURN helper response')
    return {
      profile,
      close,
      get ended() {
        return ended
      },
      async hostProfile() {
        if (ended) throw Error('TURN service stopped')
        child.stdin.write('host\n')
        const hostConfig = await next()
        if (
          hostConfig.urls?.length !== 1 ||
          hostConfig.urls[0] !== profile.urls[0] ||
          hostConfig.username !== profile.username ||
          hostConfig.credential !== profile.credential ||
          hostConfig.expires !== profile.expires
        )
          throw Error('Unexpected TURN host profile')
        return hostConfig
      },
      async stats() {
        if (ended) throw Error('TURN service stopped')
        child.stdin.write('stats\n')
        return next()
      },
    }
  } catch (e) {
    await close()
    throw e
  }
}
