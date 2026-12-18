import { readSignal, type Direct } from '../net/direct.ts'
import { exact, type Data } from '../net/protocol.ts'
import { nowSeconds, type Entry, type NodeInfo } from './entry.ts'
import { knock, reply, validKnock, validReply, type Knock, type Reply } from './wire.ts'
import { Session } from './session.ts'
import type { RelayPort } from './port.ts'

type Call = {
  session: Session
  entry: Entry
  host: boolean
  k?: Knock
  phase: 'dial' | 'waiting' | 'incoming' | 'accept' | 'offer' | 'answer' | 'connecting'
  direct?: Direct
  timer?: number
}
export class Contact {
  private port: RelayPort
  current?: Call
  private todo: NodeInfo[] = []
  private seen = new Map<string, number>()
  history: string[] = []
  constructor(port: RelayPort) {
    this.port = port
  }
  get incoming() {
    return this.current?.phase === 'incoming'
  }
  private note(message: string) {
    this.history = [message, ...this.history].slice(0, 10)
    this.port.update(message)
  }
  private timeout(c: Call) {
    if (!c.k) return
    c.timer = window.setTimeout(
      () => this.failed(c.session, '本次联系超时'),
      Math.max(0, Math.min(c.k.deadline, c.entry.expiresAt) - nowSeconds()) * 1000,
    )
  }
  private clear(c: Call, message: string, cancel: boolean) {
    if (this.current !== c) return
    this.current = undefined
    clearTimeout(c.timer)
    if (cancel && c.k && c.session.active && c.phase !== 'connecting')
      c.session.send({ op: 'cancel', call: c.k.call })
    if (!c.host) c.session.close()
    if (c.direct && !c.direct.active) c.direct.close(message)
    this.note(message)
  }
  cancel(reason = '已取消本次联系') {
    this.todo = []
    if (this.current) this.clear(this.current, reason, true)
  }
  failed(session: Session, reason: string) {
    const c = this.current
    if (c?.session !== session || c.phase === 'connecting') return
    const retry = !c.host && this.todo.length && this.port.canUse(c.entry)
    this.clear(c, new URL(session.node.url).host + ' · ' + reason, true)
    if (retry) this.next(c.entry)
    else if (!c.host) this.port.update('未能联系岛主，航图保留原记录。')
  }
  start(e: Entry, ids: string[]) {
    const { h } = this.port
    if (!this.port.canUse(e)) throw new Error('请确认中继已启用，入口有效且没有冲突。')
    if (this.current || h.finder.current || h.pending || h.candidate || h.peers.has(e.islandId))
      throw new Error('已有连接或正在接洽。')
    this.todo = e.relays.filter((n) => ids.includes(n.id))
    if (!this.todo.length) throw new Error('请先选择允许本次使用的节点。')
    this.history = []
    this.next(e)
  }
  private next(e: Entry) {
    const node = this.todo.shift()
    if (!node || !this.port.canUse(e)) return
    const { h } = this.port
    try {
      const session = new Session(
        node,
        h.me,
        {
          ready: async (s) => {
            const c = this.current
            if (!c || c.session !== s) return
            const k = await knock(h.me, node.id, { key: e.owner, islandId: e.islandId }, e.signature)
            if (c !== this.current) return
            if (!this.port.canUse(e)) return this.cancel('岛主入口已失效')
            c.k = k
            c.phase = 'waiting'
            this.timeout(c)
            if (s.send(k)) this.note('正在等岛主同意联系')
          },
          message: (s, m) => this.receive(s, m),
          failed: (s, why) => this.failed(s, why),
        },
        h.metrics,
      )
      this.current = { session, entry: e, phase: 'dial', host: false }
      this.note('正在核对节点 ' + new URL(node.url).host)
    } catch {
      this.note('无法连接所选节点')
      this.next(e)
    }
  }
  private async incomingKnock(s: Session, m: Data) {
    const { h } = this.port
    if (!(await validKnock(m, s.node.id)) || !s.active) return
    const k = m as Knock,
      now = nowSeconds()
    if (k.owner !== h.me.key || k.target !== h.me.islandId) return
    for (const [id, until] of this.seen) if (until <= now) this.seen.delete(id)
    if (this.seen.has(k.call) || this.seen.size >= 512) return
    this.seen.set(k.call, k.deadline)
    const e = this.port.permit(s, k)
    if (!e || this.current || h.finder.current || h.pending || h.candidate || h.peers.has(k.islandId)) {
      s.send(await reply(h.me, k, 'decline'))
      return
    }
    this.current = { session: s, entry: e, phase: 'incoming', k, host: true }
    this.timeout(this.current)
    this.note(h.name(k.islandId) + ' 想与你联系，请到社区中继核对。')
  }
  async decide(yes: boolean, id: string) {
    const c = this.current
    if (!c?.host || c.phase !== 'incoming' || !c.k || c.k.call !== id) throw new Error('这次联系已结束。')
    const k = c.k
    c.phase = 'accept'
    const decision = await reply(this.port.h.me, k, yes ? 'accept' : 'decline')
    if (this.current !== c) return
    if (!this.port.permit(c.session, k) || k.deadline <= nowSeconds()) return this.cancel('入口或登记已失效')
    if (!c.session.send(decision)) return
    if (!yes) this.clear(c, '已婉拒联系', false)
    else this.note('已同意本次联系，等待直连提议')
  }
  async receive(s: Session, m: Data) {
    if (m.op === 'knock' && this.port.nodes.get(s.node.id)?.session === s) return this.incomingKnock(s, m)
    const c = this.current
    if (!c || c.phase === 'connecting' || c.session !== s || !c.k || m.call !== c.k.call) return
    const { k } = c,
      { h } = this.port
    if (m.op === 'failed' && exact(m, 'op call why')) {
      const reason =
        m.why === 'offline'
          ? '岛主未在此登记'
          : m.why === 'busy'
            ? '节点或岛主正忙'
            : m.why === 'expired'
              ? '本次联系过期'
              : '对方已取消'
      if (m.why === 'cancelled') this.cancel(reason)
      else this.failed(s, reason)
      return
    }
    if (!(await validReply(m, k))) return this.failed(s, '未通过本次联系核验')
    if (this.current !== c) return
    if (c.host ? !this.port.permit(s, k) : !this.port.canUse(c.entry)) return this.cancel('入口或登记已失效')
    const r = m as Reply
    if (!c.host && c.phase === 'waiting' && r.op === 'decline') {
      this.todo = []
      this.clear(c, '岛主未同意联系，已停止尝试。', false)
      return
    }
    try {
      if (!c.host && c.phase === 'waiting' && r.op === 'accept') {
        c.phase = 'offer'
        const d = (c.direct = h.create('community'))
        this.note('岛主已同意，准备直连提议')
        const packet = await reply(h.me, k, 'offer', await d.offer())
        if (this.current !== c) return
        if (!this.port.canUse(c.entry) || k.deadline <= nowSeconds()) return this.cancel('入口或请求已失效')
        c.phase = 'answer'
        s.send(packet)
        return
      }
      if (c.host && c.phase === 'accept' && r.op === 'offer') {
        const signal = await readSignal(r.data, h.me)
        if (this.current !== c) return
        const d = (c.direct = h.create('community'))
        const packet = await reply(h.me, k, 'answer', await d.connect(signal))
        if (this.current !== c) return
        if (!this.port.permit(s, k) || k.deadline <= nowSeconds()) return this.cancel('入口或请求已失效')
        if (!s.send(packet)) return
      } else if (!c.host && c.phase === 'answer' && r.op === 'answer' && c.direct) {
        await c.direct.connect(await readSignal(r.data, h.me))
      } else return this.failed(s, '未收到配对的协商消息')
      if (this.current !== c) return
      clearTimeout(c.timer)
      c.phase = 'connecting'
      if (!c.host) s.close()
      this.todo = []
      this.note('已交换直连地址，正在重新核对玩家身份')
      c.timer = window.setTimeout(() => this.cancel('双方无法直连，不会经节点转发游戏正文。'), 30000)
    } catch {
      if (this.current === c) this.cancel('未能建立直连，请核对网络。')
    }
  }
  directEnded(d: Direct, reason?: string) {
    const c = this.current
    if (c?.direct === d) this.clear(c, reason ?? '已建立玩家直连，登岛仍需另行许可。', !!reason)
  }
}
