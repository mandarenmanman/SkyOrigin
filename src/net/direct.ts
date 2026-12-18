import { safeId } from '../ids.ts'
import type { Attempt } from './metrics.ts'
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
export async function readSignal(raw: string, me: Member, world = worldId, allowReflexive = false) {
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
    !/^a=candidate:/m.test(m.sdp) ||
    m.sdp.split(/\r?\n/).some((line) => {
      if (!/^a=candidate:/i.test(line)) return false
      const fields = line.trim().split(/\s+/)
      return fields[6] !== 'typ' || (fields[7] !== 'host' && !(allowReflexive && fields[7] === 'srflx'))
    }) ||
    (m.type === 'offer' ? m.to !== '' : m.to !== me.key) ||
    !(await verify(m.key, fields(m), m.signature))
  )
    throw new Error('连接文件无效，或并非发给本机')
  if (m.key === me.key || m.islandId === me.islandId) throw new Error('不能与自己的岛屿连接')
  return m
}
type Hooks = {
  trace: Attempt
  authenticated: (d: Direct) => void | Promise<void>
  receive: (d: Direct, m: Data) => void | Promise<void>
  closed: (d: Direct, reason: string) => void
}
const failed = '未能直连，请检查双方的网络或防火墙后重试。'
export class Direct {
  readonly trace: Attempt
  private checkingAt = 0
  private pc: RTCPeerConnection
  private channel?: RTCDataChannel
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
  constructor(me: Identity, hooks: Hooks, stun = false) {
    this.pc = new RTCPeerConnection({ iceServers: stun ? [{ urls: 'stun:stun.cloudflare.com:3478' }] : [] })
    this.trace = hooks.trace
    this.me = me
    this.hooks = hooks
    this.local = greet(me)
    this.pc.onconnectionstatechange = () => {
      if (this.pc.connectionState === 'failed' || this.pc.connectionState === 'disconnected')
        this.close(failed)
    }
    this.pc.ondatachannel = (e) => this.bind(e.channel)
    this.limit(180000, '本次连接已超时，请重新发起连接。')
  }
  private limit(ms: number, reason: string) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.close(reason), ms)
  }
  private bind(ch: RTCDataChannel) {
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
    ch.onclose = () => this.close('连接已断开')
    ch.onerror = () => this.close(failed)
    ch.onopen = () => {
      if (this.closed) return
      this.trace.stage = 'checking'
      this.checkingAt = performance.now()
      this.limit(12000, '未能完成身份核验')
      this.transmit(this.local)
    }
    ch.onmessage = (e) => {
      if (typeof e.data !== 'string' || e.data.length > 65536 || ++this.queued > 512)
        return this.close('收到不合规消息')
      this.received++
      this.trace.received++
      this.trace.receivedBytes += utf8.encode(e.data).length
      this.queue = this.queue
        .then(async () => {
          this.queued--
          if (!this.closed) await this.accept(parse(e.data))
        })
        .catch((err) => this.close(err instanceof Error ? err.message : '连接失败'))
    }
  }
  private async accept(m: Data) {
    const peer = this.other
    if (!peer) throw new Error('尚未确认对方身份')
    if (this.active) {
      if (m.type === 'card') this.trace.cardsIn++
      if (m.type === 'hello' || m.type === 'proof') throw new Error('请勿重复发送身份证明')
      if (m.worldId === worldId && m.protocol === protocol) await this.hooks.receive(this, m)
      return
    }
    if (m.protocol !== protocol) throw new Error('协议版本不兼容')
    if (m.worldId !== worldId) throw new Error('世界不一致')
    if (!this.remote) {
      if (!checkHello(m, peer) || m.nonce === this.local.nonce) throw new Error('对方身份不匹配')
      this.remote = m
      this.transmit(await prove(this.me, this.local, this.remote))
      return
    }
    if (!(await checkProof(m, peer, this.remote, this.local))) throw new Error('本次连接的身份证明无效')
    if (this.closed) return
    this.active = true
    this.trace.stage = 'connected'
    this.trace.handshakeMs = Math.max(1, Math.round(performance.now() - this.checkingAt))
    clearTimeout(this.timer)
    this.target = 'WebRTC 直连'
    try {
      const stats = await this.pc.getStats()
      stats.forEach((v) => {
        if (v.type === 'transport' && v.selectedCandidatePairId) {
          const pair = stats.get(v.selectedCandidatePairId)
          const remote = stats.get(pair?.remoteCandidateId)
          if (remote?.protocol === 'udp' || remote?.protocol === 'tcp') this.trace.transport = remote.protocol
          if (remote)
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
    if (!this.closed) await this.hooks.authenticated(this)
  }
  private transmit(m: object) {
    if (this.channel?.readyState !== 'open' || this.closed) return false
    const text = JSON.stringify(m)
    if (text.length > 65536 || this.channel.bufferedAmount > 1024 * 1024) {
      this.close('通道繁忙，请稍后重连')
      return false
    }
    try {
      this.channel.send(text)
      this.sent++
      this.trace.sent++
      this.trace.sentBytes += utf8.encode(text).length
      if ((m as Data).type === 'card') this.trace.cardsOut++
      return true
    } catch {
      this.close(failed)
      return false
    }
  }
  send(m: object) {
    return this.active && this.transmit(m)
  }
  get binding(): [string, string] {
    return [this.local.nonce, this.remote?.nonce ?? '']
  }
  async drain() {
    while (!this.closed && this.channel && this.channel.bufferedAmount > 192 * 1024)
      await new Promise((resolve) => setTimeout(resolve, 20))
    return this.active
  }
  private async description(type: 'offer' | 'answer', to: string) {
    await this.pc.setLocalDescription(
      type === 'offer' ? await this.pc.createOffer() : await this.pc.createAnswer(),
    )
    if (this.pc.iceGatheringState !== 'complete')
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error(failed)), 10000)
        this.pc.onicegatheringstatechange = () => {
          if (this.pc.iceGatheringState === 'complete') {
            clearTimeout(timeout)
            resolve()
          }
        }
      })
    const sdp = this.pc.localDescription?.sdp
    if (!sdp || !/^a=candidate:/m.test(sdp)) throw new Error(failed)
    if (!this.closed && !this.active) this.trace.stage = 'exchanging'
    const body = {
      ...head(type),
      type,
      key: this.me.key,
      islandId: this.me.islandId,
      ticket: this.ticket,
      to,
      services,
      sdp,
    }
    return JSON.stringify({ ...body, signature: await sign(this.me, fields(body)) })
  }
  async offer() {
    this.bind(this.pc.createDataChannel('sky', { ordered: true }))
    return this.description('offer', '')
  }
  async connect(m: Signal) {
    if (this.closed || this.other || (m.type === 'answer' && m.ticket !== this.ticket))
      throw new Error('这份应答不属于当前连接')
    this.other = { key: m.key, islandId: m.islandId }
    this.features = m.services.filter((x) => services.includes(x))
    await this.pc.setRemoteDescription({ type: m.type, sdp: m.sdp })
    if (m.type === 'offer') {
      this.ticket = m.ticket
      return this.description('answer', m.key)
    }
    this.limit(30000, failed)
    return ''
  }
  close(reason = '已断开连接') {
    if (this.closed) return
    if (!this.active && !reason.includes('取消')) {
      this.trace.failure =
        this.trace.stage === 'checking'
          ? '身份未核验'
          : this.trace.stage === 'gathering'
            ? '地址未就绪'
            : '通道未建立'
    }
    this.trace.stage = this.active ? 'ended' : reason.includes('取消') ? 'cancelled' : 'failed'
    this.closed = true
    this.active = false
    clearTimeout(this.timer)
    this.channel?.close()
    this.pc.close()
    this.hooks.closed(this, reason)
  }
}
