import { exact, nonce, parse, sign, worldId, type Data, type Identity } from '../net/protocol.ts'
import { Handshake, frameLimit } from '../net/secure.ts'
import { checkHello, greeting, limit, loginFields, type Hello } from './wire.ts'
import { validNode, type NodeInfo } from './entry.ts'
import type { Metrics } from '../net/metrics.ts'

type Events = {
  ready: (s: Session) => void | Promise<void>
  message: (s: Session, m: Data) => void | Promise<void>
  failed: (s: Session, reason: string) => void
}
export class Session {
  private totals: Metrics['signal']
  readonly node: NodeInfo
  private exchange = new Handshake()
  private socket: WebSocket
  private client = nonce()
  private phase: 'probe' | 'login' | 'ready' | 'closed' = 'probe'
  private deadline: number
  private started = performance.now()
  private events: Events
  private me: Identity
  ttl = 0
  capacity = 0
  latency = 0
  get active() {
    return this.phase === 'ready'
  }
  constructor(node: NodeInfo, me: Identity, events: Events, metrics: Metrics) {
    if (!validNode(node)) throw new Error('请先核对中继地址与身份指纹。')
    this.totals = metrics.signal
    this.totals.attempted++
    this.me = me
    this.node = node
    this.events = events
    const socket = (this.socket = new WebSocket(node.url))
    socket.binaryType = 'arraybuffer'
    this.deadline = window.setTimeout(() => this.fail('核对节点超时'), 8000)
    socket.onopen = () => {
      if (this.phase === 'probe') this.send({ op: 'probe', client: this.client })
    }
    let work = Promise.resolve(),
      queued = 0
    socket.onmessage = (e) => {
      const text = typeof e.data === 'string'
      if (
        (text ? e.data.length > 12288 : !(e.data instanceof ArrayBuffer) || e.data.byteLength > frameLimit) ||
        ++queued > 12
      )
        return this.fail('中继响应不合规')
      this.totals.received++
      this.totals.receivedBytes += text ? new TextEncoder().encode(e.data).length : e.data.byteLength
      work = work
        .then(async () => {
          queued--
          if (this.closed()) return
          if (text !== (this.phase === 'probe')) throw Error()
          const raw = text ? e.data : this.exchange.stream!.decode(new Uint8Array(e.data))
          if (raw !== undefined) await this.receive(parse(raw, limit))
        })
        .catch(() => this.fail('中继响应无法核验'))
    }
    socket.onclose = () => {
      void work.finally(() => this.fail('节点已断开'))
    }
    socket.onerror = () => this.fail('无法连接，可能满载、离线或证书不受信任')
  }
  private async receive(m: Data) {
    if (m.op === 'error' && exact(m, 'op why'))
      return this.fail(
        m.why === 'denied'
          ? '节点未授权此世界或账号'
          : m.why === 'busy'
            ? '节点忙或本岛已登记'
            : '节点拒绝请求',
      )
    if (this.phase === 'probe') {
      const { me, node, client } = this
      if (!(await checkHello(m, node.id, client))) return this.fail('节点指纹不符，未提交玩家身份')
      const h = m as Hello
      if (this.closed()) return
      const cipher = this.exchange.respond(h.exchange, greeting(h), limit + 64)
      const signature = await sign(me, loginFields(node.id, client, h.salt, worldId, me, h.exchange, cipher))
      if (this.closed()) return
      this.ttl = h.ttl
      this.capacity = h.capacity
      this.latency = Math.round(performance.now() - this.started)
      if (!this.send({ op: 'establish', cipher })) return
      this.phase = 'login'
      this.send({ op: 'login', world: worldId, islandId: me.islandId, key: me.key, signature })
    } else if (this.phase === 'login') {
      if (!exact(m, 'op') || m.op !== 'ready') return this.fail('登记握手异常')
      clearTimeout(this.deadline)
      this.phase = 'ready'
      this.totals.authenticated++
      await this.events.ready(this)
    } else if (this.active) await this.events.message(this, m)
  }
  private closed() {
    return this.phase === 'closed'
  }
  send(data: object) {
    if (this.closed()) return false
    const raw = JSON.stringify(data)
    const bytes = new TextEncoder().encode(raw).byteLength
    try {
      if (
        bytes <= limit &&
        this.socket.readyState === WebSocket.OPEN &&
        this.socket.bufferedAmount < limit * 2
      ) {
        if (this.phase === 'probe') {
          if (!['probe', 'establish'].includes(String((data as Data).op))) return false
          this.socket.send(raw)
          this.totals.sent++
          this.totals.sentBytes += bytes
        } else {
          for (const frame of this.exchange.stream!.encode(raw)) {
            this.socket.send(frame)
            this.totals.sent++
            this.totals.sentBytes += frame.byteLength
          }
        }
        const op = (data as Data).op
        if (op === 'probe') this.totals.probed++
        if (op === 'listen') this.totals.registrations++
        if (op === 'knock') this.totals.requests++
        return true
      }
    } catch {
      /* A connection may have closed while signing. */
    }
    this.fail('未能送达节点')
    return false
  }
  fail(reason: string) {
    if (this.closed()) return
    this.totals.failures++
    this.close()
    this.events.failed(this, reason)
  }
  close() {
    if (this.closed()) return
    this.phase = 'closed'
    clearTimeout(this.deadline)
    this.exchange.close()
    this.socket.close()
  }
}
