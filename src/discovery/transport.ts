import type { Event } from 'nostr-tools/pure'
import { exact, nonce, parse, utf8 } from '../net/protocol.ts'
import type { Metrics } from '../net/metrics.ts'
import { validURL } from '../relay/entry.ts'
import { eventKind, maxNodes } from './mode.ts'

export const defaults = ['wss://relay.damus.io/', 'wss://nos.lol/']
export function publicURLs(raw: string) {
  const nodes = raw.trim().split(/\s+/)
  if (!nodes.length || nodes.length > maxNodes || !nodes.every(validURL))
    throw new Error('每行一条 wss:// 中继地址，最多填 3 个，不含密码或查询参数。')
  return [...new Set(nodes.map((node) => new URL(node).href))]
}
export function localURL() {
  if (
    !['http:', 'https:'].includes(location.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
  )
    return ''
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/__skyorigin/nearby'
}
export function frame(raw: unknown): unknown[] | undefined {
  if (typeof raw !== 'string' || raw.length > 128 * 1024) return
  const body = parse('{"frame":' + raw + '}', 128 * 1024)
  if (exact(body, 'frame') && Array.isArray(body.frame)) return body.frame
}
type Hooks = {
  enabled: () => boolean
  ready: (node: LiveNode) => void
  change: () => void
  receive: (event: unknown) => void
}

export class LiveNode {
  readonly url: string
  private metrics: Metrics
  private hooks: Hooks
  private socket?: WebSocket
  private id = nonce()
  private timer = 0
  private retries = 0
  private awaiting = new Set<string>()
  private ackTimer = 0
  failed = false
  ready = false
  status = '连接中'
  constructor(url: string, metrics: Metrics, hooks: Hooks) {
    this.url = url
    this.metrics = metrics
    this.hooks = hooks
  }
  private send(frame: unknown[]) {
    const ws = this.socket
    if (!ws || ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 256 * 1024) return false
    const data = JSON.stringify(frame)
    try {
      ws.send(data)
      this.metrics.signal.sent++
      this.metrics.signal.sentBytes += utf8.encode(data).length
      return true
    } catch {
      return false
    }
  }
  publish(event: Event) {
    if (!this.ready || !this.send(['EVENT', event])) return false
    this.awaiting.add(event.id)
    if (this.awaiting.size > 64) this.awaiting.delete(this.awaiting.values().next().value!)
    if (!this.ackTimer && this.status !== '节点已确认发布') {
      this.ackTimer = window.setTimeout(() => {
        this.ackTimer = 0
        if (this.awaiting.size && this.status !== '节点已确认发布') {
          this.status = '未确认发布'
          this.hooks.change()
        }
      }, 8000)
    }
    return true
  }
  open(pub: string, topics: string[]) {
    if (!this.hooks.enabled()) return
    this.failed = false
    const metrics = this.metrics.signal
    metrics.attempted++
    const fail = (reason: string, retry = false) => {
      metrics.failures++
      this.close()
      this.status = reason
      this.failed = true
      if (retry && this.retries < 3) {
        this.failed = false
        this.status += '，将重试'
        const delay = [3000, 10000, 30000][this.retries++]
        this.timer = window.setTimeout(() => this.open(pub, topics), delay)
      }
      this.hooks.change()
    }
    let ws: WebSocket
    try {
      ws = this.socket = new WebSocket(this.url)
    } catch {
      return fail('无法访问')
    }
    this.status = '连接中'
    this.timer = window.setTimeout(() => fail('连接超时', true), 12000)
    ws.onclose = () => fail('连接断开', true)
    ws.onerror = () => fail('无法访问', true)
    ws.onopen = () => {
      if (!this.hooks.enabled()) return this.close()
      this.id = nonce()
      if (
        !this.send([
          'REQ',
          this.id,
          { kinds: [eventKind], '#t': topics, limit: 0 },
          { kinds: [eventKind], '#p': [pub], limit: 0 },
        ])
      )
        return fail('订阅失败')
      this.status = '等待订阅'
      this.hooks.change()
    }
    let tokens = 96,
      last = Date.now()
    ws.onmessage = (event) => {
      const now = Date.now()
      tokens = Math.min(96, tokens + (now - last) / 75) - 1
      last = now
      if (tokens < 0 || typeof event.data !== 'string' || event.data.length > 128 * 1024)
        return fail('消息过多或过长')
      metrics.received++
      metrics.receivedBytes += utf8.encode(event.data).length
      let msg
      try {
        msg = frame(event.data)
      } catch {
        return
      }
      if (!msg) return
      const [op, id, data] = msg
      if (op === 'AUTH') return fail('要求额外登录')
      if (op === 'NOTICE' || (op === 'CLOSED' && id === this.id)) return fail('不接受订阅')
      if (op === 'OK' && typeof id === 'string' && this.awaiting.delete(id)) {
        if (data !== true) {
          const reason = msg[3]
          if (typeof reason === 'string' && /\brate[- ]?limit|\btoo many\b/i.test(reason))
            return fail('节点限流，请稍后再试')
          return fail('拒绝发布，请换节点')
        }
        if (this.status !== '节点已确认发布') {
          this.status = '节点已确认发布'
          this.hooks.change()
        }
      }
      if (id !== this.id) return
      if (op === 'EOSE' && !this.ready) {
        clearTimeout(this.timer)
        this.status = '已订阅'
        this.ready = true
        metrics.probed++
        this.hooks.ready(this)
      } else if (op === 'EVENT' && msg.length === 3 && this.ready) this.hooks.receive(data)
    }
  }
  close() {
    clearTimeout(this.timer)
    clearTimeout(this.ackTimer)
    this.ackTimer = 0
    this.awaiting.clear()
    const ws = this.socket
    if (ws) {
      ws.onclose = ws.onerror = ws.onopen = ws.onmessage = null
      if (this.ready) this.send(['CLOSE', this.id])
      ws.close()
    }
    this.socket = undefined
    this.ready = false
  }
}
