import { exact, parse } from './protocol.ts'

export type TurnMode = 'turn' | 'turn-only'
export type TurnAccess = {
  mode: TurnMode
  server: { urls: string[]; username: string; credential: string }
  expires?: number
}

export const turnChoice = (value: unknown): value is TurnMode => value === 'turn' || value === 'turn-only'
export function compatibleTurn(local: TurnAccess | undefined, remote: unknown): TurnAccess | undefined {
  if (!local || !turnChoice(remote)) return
  return { ...local, mode: local.mode === 'turn-only' || remote === 'turn-only' ? 'turn-only' : 'turn' }
}

function validURL(text: unknown): text is string {
  if (typeof text !== 'string' || text.length > 320) return false
  const m = /^(turns?):(\[[\da-fA-F:]+\]|[a-zA-Z\d.-]+)(?::([1-9]\d{0,4}))?(?:\?transport=(udp|tcp))?$/.exec(
    text,
  )
  if (!m || m[0] !== text || (m[3] && Number(m[3]) > 65535) || (m[1] === 'turns' && m[4] === 'udp'))
    return false
  const host = m[2]
  if (host.startsWith('[')) {
    try {
      return new URL('https://' + host).hostname.length > 0
    } catch {
      return false
    }
  }
  if (/^[\d.]+$/.test(host))
    return (
      host.split('.').length === 4 &&
      host.split('.').every((x) => /^(0|[1-9]\d{0,2})$/.test(x) && Number(x) < 256)
    )
  return (
    host.length <= 253 && host.split('.').every((label) => /^[\da-z](?:[\da-z-]{0,61}[\da-z])?$/i.test(label))
  )
}
const field = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !/[^\x21-\x7e]/.test(v)
export function checkExpiry(turn?: TurnAccess) {
  if (turn?.expires !== undefined && turn.expires <= Math.floor(Date.now() / 1000))
    throw new Error('TURN 配置已过期，请向服务提供者获取新配置。')
}

// The evaluation profile lists alternative transports for the same server.
// Ask for one allocation. Never substitute a host or infer expiry from a password,
// an opaque username, or the time at which a credential was pasted.
function evaluationUDP(urls: unknown, ttl: unknown): string {
  const host = 'aws-global-1.c.rstream.io'
  const udp = 'turn:' + host + ':3478?transport=udp'
  const expected = [
    udp,
    'turn:' + host + ':3478?transport=tcp',
    'turns:' + host + ':5349?transport=udp',
    'turns:' + host + ':5349?transport=tcp',
  ]
  if (
    ttl !== 3600 ||
    !Array.isArray(urls) ||
    urls.length !== expected.length ||
    !expected.every((url) => urls.includes(url))
  )
    throw Error()
  return udp
}

export type TurnLimit = 486 | 508
export function turnLimitHint(code?: TurnLimit) {
  if (code === 486) return 'TURN 分配已达限额（486）。请关闭多余的连接，至少等 1 分钟再试。'
  if (code === 508) return 'TURN 暂无可用的中转地址（508）。请至少等 1 分钟再试。'
}

// Only a locally entered profile can provide a URL or password. Never put it in a
// negotiation message, a diagnostic, an error string or persistent browser storage.
export function readTurn(text: string, mode: unknown): TurnAccess {
  let turn: TurnAccess
  try {
    const v = parse(text.trim(), 2048)
    if (!turnChoice(mode)) throw Error()
    let urls: unknown[]
    if ('ttl' in v) {
      if (!exact(v, 'urls username credential ttl')) throw Error()
      urls = [evaluationUDP(v.urls, v.ttl)]
    } else if (exact(v, 'urls username credential') || exact(v, 'urls username credential expires'))
      urls = Array.isArray(v.urls) ? v.urls : [v.urls]
    else throw Error()
    if (
      !urls.length ||
      urls.length > 4 ||
      !urls.every(validURL) ||
      !field(v.username, 256) ||
      !field(v.credential, 512)
    )
      throw Error()
    if ('expires' in v && (typeof v.expires !== 'number' || !Number.isSafeInteger(v.expires))) throw Error()
    turn = {
      mode,
      server: { urls: [...new Set<string>(urls)], username: v.username, credential: v.credential },
      expires: v.expires as number | undefined,
    }
  } catch {
    throw new Error('TURN 配置无效。请粘贴包含 urls、username、credential 的完整配置。')
  }
  checkExpiry(turn)
  return turn
}
export function rtcConfig(stun: boolean, turn?: TurnAccess): RTCConfiguration {
  if (turn) {
    checkExpiry(turn)
    return { iceServers: [turn.server], iceTransportPolicy: turn.mode === 'turn-only' ? 'relay' : 'all' }
  }
  return { iceServers: stun ? [{ urls: 'stun:stun.cloudflare.com:3478' }] : [] }
}
export const hasRelay = (sdp: string) =>
  /^a=candidate:\S+\s+\d+\s+\S+\s+\d+\s+\S+\s+\d+\s+typ\s+relay\b/m.test(sdp)
export function permittedCandidates(sdp: string, stun: boolean, turn?: TurnMode) {
  if (!/^a=candidate:/m.test(sdp)) return false
  return sdp.split(/\r?\n/).every((line) => {
    if (!/^\s*a=candidate:/i.test(line)) return true
    if (!line.startsWith('a=candidate:')) return false
    const parts = line.trim().split(/\s+/)
    if (parts[6] !== 'typ' || parts.slice(8).includes('typ')) return false
    const type = parts[7]
    if (turn === 'turn-only') return type === 'relay'
    return (
      type === 'host' ||
      (type === 'srflx' && (stun || turn === 'turn')) ||
      (type === 'relay' && turn === 'turn')
    )
  })
}
