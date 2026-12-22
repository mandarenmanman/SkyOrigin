import { hasRelay, permittedCandidates, rtcConfig, type TurnAccess, type TurnMode } from './turn.ts'
import { safeId } from '../ids.ts'
import { Handshake, frameLimit, messageLimit } from './secure.ts'
import { candidateKind, type Attempt } from './metrics.ts'
import {
  checkHello,
  checkProof,
  greet,
  head,
  matches,
  nonce,
  parse,
  protocol,
  prove,
  services,
  sign,
  sized,
  textField,
  utf8,
  verify,
  worldId,
  type Data,
  type Hello,
  type Identity,
  type Member,
  type Header,
} from './protocol.ts'

export type Signal = Header &
  Member & {
    type: 'offer' | 'answer'
    ticket: string
    to: string
    services: string[]
    sdp: string
    signature: string
  }
function fields(m: Omit<Signal, 'signature'>) {
  return [protocol, m.worldId, m.type, m.key, m.islandId, m.ticket, m.to, m.services, m.sdp]
}
export async function readSignal(
  raw: string,
  me: Member,
  world = worldId,
  allowReflexive = false,
  turn?: TurnMode,
) {
  const data = parse(raw, 48000)
  if (data.protocol !== protocol) throw new Error('协议版本不兼容')
  if (data.worldId !== world) throw new Error('世界不同，无法直连')
  const m = data as Signal
  if (
    !['offer', 'answer'].includes(m.type) ||
    !matches(data, m.type, 'key islandId ticket to services sdp signature', world) ||
    !safeId(m.islandId) ||
    !sized(m.ticket, 16) ||
    !Array.isArray(m.services) ||
    m.services.length > 32 ||
    !m.services.every((s) => textField(s, 48)) ||
    typeof m.sdp !== 'string' ||
    !m.sdp.startsWith('v=0') ||
    !/^m=application /m.test(m.sdp) ||
    /^m=(?!application )/m.test(m.sdp) ||
    !/^a=fingerprint:sha-256 /im.test(m.sdp) ||
    !permittedCandidates(m.sdp, allowReflexive, turn) ||
    (m.type === 'offer' ? m.to !== '' : m.to !== me.key) ||
    !(await verify(m.key, fields(m), m.signature))
  )
    throw new Error('连接文件无效，或并非发给本机')
  if (m.key === me.key || m.islandId === me.islandId) throw new Error('不能与自己的岛屿连接')
  return m
}
type Hooks = {
  trace: Attempt
  advertised?: string[]
  reconnect?: boolean
  canResume?: (d: Direct) => boolean
  change?: (message?: string) => void
  authenticated: (d: Direct) => void | Promise<void>
  receive: (d: Direct, m: Data) => void | Promise<void>
  closed: (d: Direct, reason: string) => void
}
const failed = '未能直连，请检查双方的网络或防火墙后重试。'
const hasMapping = (sdp: string) => /^a=candidate:.*\styp srflx\b/m.test(sdp)

// A data-only session can already have a usable mapping while ICE waits on
// another interface. A descriptor is still signed exactly once, without trickle ICE.
export function collectAddresses(
  pc: RTCPeerConnection,
  probe: boolean,
  stop: AbortSignal,
  deadlineMs = 10000,
  settleMs = 1500,
  turn?: TurnMode,
): Promise<{ sdp: string; state: 'partial' | 'complete' }> {
  return new Promise((resolve, reject) => {
    let quiet: ReturnType<typeof setTimeout> | undefined
    const deadline = setTimeout(finish, deadlineMs)
    const usable = (sdp: string) => (turn ? hasRelay(sdp) : probe && hasMapping(sdp))
    function finish() {
      clearTimeout(deadline)
      clearTimeout(quiet)
      pc.removeEventListener('icecandidate', check)
      pc.removeEventListener('icegatheringstatechange', check)
      stop.removeEventListener('abort', finish)
      if (stop.aborted || pc.signalingState === 'closed') return reject(new Error('连接已取消'))
      const sdp = pc.localDescription?.sdp ?? ''
      const complete = pc.iceGatheringState === 'complete'
      if (!permittedCandidates(sdp, probe, turn) || (!complete && !usable(sdp)))
        return reject(new Error(turn ? 'TURN 地址未就绪，请检查服务、配置和有效期。' : failed))
      resolve({ sdp, state: complete ? 'complete' : 'partial' })
    }
    function check() {
      if (stop.aborted || pc.iceGatheringState === 'complete') return finish()
      if (!usable(pc.localDescription?.sdp ?? '')) return
      clearTimeout(quiet)
      quiet = setTimeout(finish, settleMs)
    }
    stop.addEventListener('abort', finish, { once: true })
    pc.addEventListener('icegatheringstatechange', check)
    pc.addEventListener('icecandidate', check)
    check()
  })
}
export class Direct {
  private gathering = new AbortController()
  readonly trace: Attempt
  private checkingAt = 0
  private grace = 0
  private lastReceivedAt = 0
  private supported: string[]
  private probe?: { id: string; at: number; timer: number }
  private lastEcho = -Infinity
  private peerEnded = false
  private settleMs = 1500
  private relayRejected = false
  relayTimedOut = false
  interrupted = false
  private pc: RTCPeerConnection
  private channel?: RTCDataChannel
  private handshake = new Handshake()
  private queuedBytes = 0
  private local: Hello
  private remote?: Hello
  private timer = 0
  private queue = Promise.resolve()
  private queued = 0
  private hooks: Hooks
  private me: Identity
  other?: Member
  ticket = nonce()
  features: string[] = []
  active = false
  closed = false
  sent = 0
  received = 0
  target = '等待连接'
  constructor(me: Identity, hooks: Hooks, stun = false, turn?: TurnAccess) {
    this.trace = hooks.trace
    this.supported = [
      ...(hooks.advertised ?? services),
      'echo/1',
      ...(hooks.reconnect ? ['resume/1', 'resume-fast/1'] : []),
    ]
    // A single public URL can yield several relay candidates on different
    // interfaces. Only the local host's loopback route gets the shorter wait.
    if (
      turn?.mode === 'turn-only' &&
      turn.server.urls.length === 1 &&
      /^turn:(?:127\.0\.0\.1|\[::1\]|localhost)(?::\d+)?(?:\?transport=udp)?$/i.test(turn.server.urls[0])
    )
      this.settleMs = 200
    this.trace.path.probe = !turn && stun
    this.trace.path.turn = turn?.mode
    try {
      this.pc = new RTCPeerConnection(rtcConfig(stun, turn))
    } catch {
      this.trace.stage = 'failed'
      this.trace.failure = '地址未就绪'
      this.trace.path.gathering = 'failed'
      throw new Error(turn ? '无法启动 TURN，请检查浏览器和临时配置。' : '无法启动 WebRTC 连接。')
    }
    this.me = me
    this.hooks = hooks
    this.local = greet(me)
    // A working route can coexist with an error from another interface. Keep
    // only a known allocation error and use it only if gathering fails.
    if (turn)
      this.pc.onicecandidateerror = ({ errorCode }) => {
        // Never multiply a refused allocation or an authentication error.
        if (errorCode >= 300 && errorCode < 700) this.relayRejected = true
        if (
          !this.closed &&
          this.trace.path.gathering === 'pending' &&
          (errorCode === 486 || errorCode === 508)
        )
          this.trace.path.turnLimit = errorCode
      }
    this.pc.onconnectionstatechange = () => this.networkChanged()
    this.pc.ondatachannel = (e) => this.bind(e.channel, true)
    this.limit(180000, '本次连接已超时，请重新发起连接。')
  }
  private networkChanged() {
    if (this.closed) return
    const state = this.pc.connectionState
    if (state === 'failed') return this.lost()
    if (!this.active) return
    const path = this.trace.path
    if (state === 'connected' && path.recovering) {
      clearTimeout(this.grace)
      path.recovering = false
      path.restored++
      void this.refreshPath()
      this.hooks.change?.('网络已恢复，继续原来的连接。')
    } else if (state === 'disconnected' && !path.recovering) {
      path.recovering = true
      // A negotiated, still-armed relay-only session can redial promptly.
      // Keep the longer grace for direct links and anyone who opted out.
      const redial =
        path.turn === 'turn-only' && this.features.includes('resume/1') && this.hooks.canResume?.(this)
      // The browser has usually already spent several seconds probing ICE.
      // Do not wait another full five seconds after a sustained interruption.
      // A recently authenticated frame still protects short, recoverable gaps.
      const fast = redial && this.features.includes('resume-fast/1')
      const sinceLast = Math.max(0, performance.now() - this.lastReceivedAt)
      const hold = fast ? Math.max(1200, 4800 - sinceLast) : redial ? 5000 : 12000
      this.grace = window.setTimeout(() => {
        if (this.pc.connectionState === 'connected') this.networkChanged()
        else this.lost()
      }, hold)
      this.hooks.change?.('网络暂时中断，正在等待恢复。')
    }
  }
  private lost() {
    if (this.closed) return
    this.interrupted = this.active
    this.close(failed)
  }
  private limit(ms: number, reason: string) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.close(reason), ms)
  }
  private bind(ch: RTCDataChannel, incoming = false) {
    if (
      this.channel ||
      ch.label !== 'sky' ||
      !ch.ordered ||
      ch.maxRetransmits !== null ||
      ch.maxPacketLifeTime !== null
    ) {
      ch.close()
      this.close('通道不符合直连约定')
      return
    }
    this.channel = ch
    ch.binaryType = 'arraybuffer'
    ch.onclose = () => {
      if (
        this.trace.path.recovering ||
        this.pc.connectionState === 'failed' ||
        (this.active &&
          !this.peerEnded &&
          this.features.includes('resume-fast/1') &&
          this.hooks.canResume?.(this))
      )
        this.lost()
      else this.close('连接已断开')
    }
    ch.onerror = () => this.lost()
    // An incoming channel can already be open while the creator is still
    // connecting. Wait for its valid hello before sending anything back.
    let checking = false
    const begin = () => {
      if (this.closed || checking || ch.readyState !== 'open') return
      checking = true
      this.trace.stage = 'checking'
      this.checkingAt = performance.now()
      this.limit(12000, '未能完成身份核验')
      if (!incoming) {
        try {
          this.local.exchange = this.handshake.start()
          if (!this.transmit(this.local)) this.close('无法启动混合协商')
        } catch {
          this.close('无法启动混合协商')
        }
      }
    }
    ch.onopen = begin
    ch.onmessage = (e) => {
      if (this.closed) return
      begin()
      const raw: unknown = e.data
      const bytes =
        typeof raw === 'string' && raw.length <= 4096
          ? utf8.encode(raw).length
          : raw instanceof ArrayBuffer
            ? raw.byteLength
            : 0
      if (
        !checking ||
        !bytes ||
        bytes > frameLimit ||
        ++this.queued > 512 ||
        (this.queuedBytes += bytes) > 4 * messageLimit
      )
        return this.close('收到不合规消息')
      this.trace.receivedBytes += bytes
      this.queue = this.queue
        .then(async () => {
          this.queued--
          this.queuedBytes -= bytes
          if (this.closed) return
          let text: string | undefined
          if (!this.remote) {
            if (typeof raw !== 'string') throw Error('缺少混合协商问候')
            text = raw
          } else {
            const stream = this.handshake.stream
            if (!stream || !(raw instanceof ArrayBuffer)) throw Error('拒绝未加密的消息')
            text = stream.decode(new Uint8Array(raw))
            if (text === undefined) return
          }
          this.received++
          this.trace.received++
          await this.accept(parse(text, this.remote ? messageLimit : 4096), incoming)
        })
        .catch((err) => this.close(err instanceof Error ? err.message : '连接失败'))
    }
    begin()
  }
  private async accept(m: Data, incoming = false) {
    const peer = this.other
    if (!peer) throw new Error('尚未确认对方身份')
    if (this.active) {
      this.lastReceivedAt = performance.now()
      if (this.features.includes('resume/1') && matches(m, 'resume/1', 'op') && m.op === 'bye') {
        this.peerEnded = true
        return this.close('对方已结束连接。')
      }
      if (m.type === 'echo/1' && this.features.includes('echo/1')) {
        if (!matches(m, 'echo/1', 'op id') || !sized(m.id, 16)) return
        const now = performance.now()
        if (m.op === 'ping' && now - this.lastEcho >= 200) {
          this.lastEcho = now
          this.transmit({ ...head('echo/1'), op: 'pong', id: m.id })
        } else if (m.op === 'pong' && this.probe?.id === m.id) {
          clearTimeout(this.probe.timer)
          this.trace.path.roundTrip = Math.max(1, Math.round(now - this.probe.at))
          this.probe = undefined
          this.hooks.change?.()
        }
        return
      }
      if (m.type === 'card') this.trace.cardsIn++
      if (m.type === 'hello' || m.type === 'proof') throw new Error('请勿重复发送身份证明')
      if (m.worldId === worldId && m.protocol === protocol) await this.hooks.receive(this, m)
      return
    }
    if (m.protocol !== protocol) throw new Error('协议版本不兼容')
    if (m.worldId !== worldId) throw new Error('世界不一致')
    if (!this.remote) {
      if (!checkHello(m, peer) || m.nonce === this.local.nonce) throw new Error('对方身份不匹配')
      const [a, b] = incoming ? [m, this.local] : [this.local, m]
      const binding = [protocol, worldId, this.ticket, a.key, a.nonce, b.key, b.nonce]
      if (incoming) {
        this.local.exchange = this.handshake.respond(m.exchange, binding)
        if (!this.transmit(this.local)) return this.close('无法发送身份问候')
      } else this.handshake.finish(m.exchange, binding)
      this.remote = m
      if (!this.transmit(await prove(this.me, this.local, this.remote))) this.close('无法发送双签名证明')
      return
    }
    if (!(await checkProof(m, peer, this.remote, this.local))) throw new Error('本次连接的身份证明无效')
    if (this.closed) return
    this.active = true
    this.lastReceivedAt = performance.now()
    this.trace.stage = 'connected'
    this.trace.handshakeMs = Math.max(1, Math.round(performance.now() - this.checkingAt))
    clearTimeout(this.timer)
    this.target = this.trace.path.turn === 'turn-only' ? 'TURN 中转' : 'WebRTC 连接'
    await this.refreshPath()
    if (!this.closed) await this.hooks.authenticated(this)
  }
  measure() {
    if (!this.active || this.closed || this.probe || !this.features.includes('echo/1')) return
    const id = nonce()
    const at = performance.now()
    if (!this.transmit({ ...head('echo/1'), op: 'ping', id })) return
    this.trace.path.roundTrip = 0
    const timer = window.setTimeout(() => {
      if (this.probe?.id !== id) return
      this.probe = undefined
      this.trace.path.roundTrip = -1
      this.hooks.change?.()
    }, 10000)
    this.probe = { id, at, timer }
  }
  async refreshPath() {
    if (this.closed || !this.active) return
    try {
      const stats = await this.pc.getStats()
      if (this.closed) return
      stats.forEach((v) => {
        if (v.type === 'transport' && v.selectedCandidatePairId) {
          const pair = stats.get(v.selectedCandidatePairId)
          const remote = stats.get(pair?.remoteCandidateId)
          const local = stats.get(pair?.localCandidateId)
          this.trace.path.local = candidateKind(local?.candidateType)
          const proto = local?.relayProtocol
          this.trace.path.relayProtocol =
            proto === 'udp' || proto === 'tcp' || proto === 'tls' ? proto : 'unknown'
          this.trace.path.remote = candidateKind(remote?.candidateType)
          if (remote?.protocol === 'udp' || remote?.protocol === 'tcp') this.trace.transport = remote.protocol
          if (this.relayed)
            this.target =
              'TURN 中转' +
              (this.trace.path.relayProtocol === 'unknown'
                ? ''
                : ' · 到服务器 ' + this.trace.path.relayProtocol.toUpperCase())
          else if (remote)
            this.target = [
              remote.protocol,
              remote.candidateType,
              remote.address || '浏览器隐藏地址',
              remote.port,
            ].join(' · ')
        }
      })
    } catch {
      /* Some browsers withhold diagnostic stats. */
    }
  }
  get relayed() {
    const { local, remote, turn } = this.trace.path
    return (
      local === 'relay' ||
      remote === 'relay' ||
      (turn === 'turn-only' && local === 'unknown' && remote === 'unknown')
    )
  }
  private transmit(m: object) {
    if (this.channel?.readyState !== 'open' || this.closed) return false
    const text = JSON.stringify(m)
    if (text.length > messageLimit || this.channel.bufferedAmount > messageLimit) {
      this.close('通道繁忙，请稍后重连')
      return false
    }
    try {
      if (m === this.local && !this.remote && !this.active) {
        this.channel.send(text)
        this.trace.sentBytes += utf8.encode(text).length
      } else {
        const stream = this.handshake.stream
        if (!stream) return false
        for (const frame of stream.encode(text)) {
          this.channel.send(frame)
          this.trace.sentBytes += frame.length
        }
      }
      this.sent++
      this.trace.sent++
      if ((m as Data).type === 'card') this.trace.cardsOut++
      return true
    } catch {
      this.lost()
      return false
    }
  }
  send(m: object) {
    return this.active && this.transmit(m)
  }
  takeReunionKey() {
    if (this.active && this.features.includes('resume/1')) return this.handshake.stream?.takeReunionKey()
  }
  get binding(): [string, string] {
    return [this.local.nonce, this.remote?.nonce ?? '']
  }
  async drain() {
    while (!this.closed && this.channel && this.channel.bufferedAmount > 192 * 1024)
      await new Promise((resolve) => setTimeout(resolve, 20))
    return this.active
  }
  private async description(type: 'offer' | 'answer', to: string, gatherMs = 10000) {
    await this.pc.setLocalDescription(
      type === 'offer' ? await this.pc.createOffer() : await this.pc.createAnswer(),
    )
    const path = this.trace.path
    const { sdp, state } = await collectAddresses(
      this.pc,
      path.probe,
      this.gathering.signal,
      gatherMs,
      this.settleMs,
      path.turn,
    ).catch((error) => {
      path.gathering = 'failed'
      this.relayTimedOut =
        !this.closed &&
        !this.relayRejected &&
        path.turn === 'turn-only' &&
        this.pc.iceGatheringState !== 'complete' &&
        !hasRelay(this.pc.localDescription?.sdp ?? '')
      throw error
    })
    path.gathering = state
    path.turnLimit = undefined
    path.localMapping = hasMapping(sdp)
    path.localRelay = hasRelay(sdp)
    if (!this.closed && !this.active) this.trace.stage = 'exchanging'
    const body = {
      ...head(type),
      type,
      key: this.me.key,
      islandId: this.me.islandId,
      ticket: this.ticket,
      to,
      services: this.supported,
      sdp,
    }
    return JSON.stringify({ ...body, signature: await sign(this.me, fields(body)) })
  }
  async offer(gatherMs?: number) {
    this.bind(this.pc.createDataChannel('sky', { ordered: true }))
    return this.description('offer', '', gatherMs)
  }
  async connect(m: Signal, gatherMs?: number) {
    if (this.closed || this.other || (m.type === 'answer' && m.ticket !== this.ticket))
      throw new Error('这份应答不属于当前连接')
    this.other = { key: m.key, islandId: m.islandId }
    this.features = m.services.filter((x) => this.supported.includes(x))
    await this.pc.setRemoteDescription({ type: m.type, sdp: m.sdp })
    this.trace.path.remoteMapping = hasMapping(m.sdp)
    this.trace.path.remoteRelay = hasRelay(m.sdp)
    if (m.type === 'offer') {
      this.ticket = m.ticket
      return this.description('answer', m.key, gatherMs)
    }
    if (!this.closed && !this.active && this.trace.stage !== 'checking') this.limit(30000, failed)
    return ''
  }
  close(reason = '已断开连接') {
    if (this.closed) return
    if (this.trace.path.turn && reason === failed) reason = '连接中断，请检查中转服务和双方网络。'
    if (!this.active && !reason.includes('取消')) {
      this.trace.failure =
        this.trace.stage === 'checking'
          ? '身份未核验'
          : this.trace.stage === 'gathering'
            ? '地址未就绪'
            : '通道未建立'
    }
    // Chromium can report an immediate pc.close() to the other side as
    // an SCTP error. Flush an authenticated goodbye before closing transport.
    const goodbye =
      this.active &&
      !this.interrupted &&
      !this.peerEnded &&
      this.features.includes('resume/1') &&
      this.channel?.readyState === 'open'
    this.trace.stage = this.active ? 'ended' : reason.includes('取消') ? 'cancelled' : 'failed'
    this.closed = true
    clearTimeout(this.grace)
    clearTimeout(this.probe?.timer)
    this.probe = undefined
    this.trace.path.recovering = false
    if (this.trace.path.roundTrip === 0) this.trace.path.roundTrip = undefined
    this.gathering.abort()
    this.active = false
    clearTimeout(this.timer)
    if (goodbye && this.channel) {
      const channel = this.channel
      const timer = window.setTimeout(() => this.pc.close(), 3000)
      channel.onclose = () => {
        clearTimeout(timer)
        this.pc.close()
      }
      channel.onmessage = null
      try {
        const raw = JSON.stringify({ ...head('resume/1'), op: 'bye' })
        for (const frame of this.handshake.stream!.encode(raw)) {
          channel.send(frame)
          this.trace.sentBytes += frame.length
        }
        this.trace.sent++
        this.sent++
        channel.close()
      } catch {
        clearTimeout(timer)
        this.pc.close()
      }
    } else {
      this.channel?.close()
      this.pc.close()
    }
    this.handshake.close()
    this.hooks.closed(this, reason)
  }
}
