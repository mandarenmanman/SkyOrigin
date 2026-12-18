import type { Harbor, Listener } from '../net/harbor.ts'
import { readSignal, type Direct } from '../net/direct.ts'
import { nonce, worldId } from '../net/protocol.ts'
import { nowSeconds } from '../relay/entry.ts'
import { callSeconds, type Scope } from './mode.ts'
import { routeFor, type Beacon, type Packet } from './wire.ts'
import { publicURLs, localURL } from './transport.ts'
import { Room } from './room.ts'

type Call = {
  call: string
  deadline: number
  peer: Beacon
  stun: boolean
  phase: 'waiting' | 'incoming' | 'accepted' | 'gathering' | 'answer' | 'connecting'
  direct?: Direct
  timer?: number
  retry?: number
}
export class Finder {
  room?: Room
  current?: Call
  info = ''
  private recent?: Direct
  private generation = 0
  private h: Harbor
  private update: Listener
  private seen = new Map<string, number>()
  constructor(h: Harbor, update: Listener) {
    this.h = h
    this.update = update
  }
  get incoming() {
    return this.current?.phase === 'incoming'
  }
  private note(message: string) {
    this.info = message
    this.update(message)
  }
  private get busy() {
    return !!(
      this.h.pending ||
      this.h.candidate ||
      this.h.relay.contact.current ||
      this.h.shop.watching ||
      this.h.mode === 'closed'
    )
  }
  async start(
    scope: Scope,
    options: { urls?: string; code?: string; ids?: string[]; stun?: boolean; creator?: boolean } = {},
  ) {
    if (this.busy || this.current || this.room) throw new Error('请先开放云港并结束上次联系。')
    const gen = ++this.generation
    const urls = scope === 'local' ? [localURL()] : publicURLs(options.urls ?? '')
    if (!urls[0]) throw new Error('本机发现需要从本地预览网址进入游戏。')
    const code = scope === 'invite' ? (options.code?.trim() ?? '') : ''
    const ids = [...new Set(options.ids)]
    if (scope === 'friends' && (ids.length > 8 || !ids.length))
      throw new Error('请选择 1 到 8 位已登记的朋友。')
    const routes =
      scope === 'friends'
        ? await Promise.all(ids.map((id) => routeFor(this.h.me, scope, this.h.chart.members.get(id))))
        : [await routeFor(this.h.me, scope, undefined, code, options.creator)]
    if (gen !== this.generation || this.busy || this.room || this.current) return
    this.seen.clear()
    this.info = ''
    const room: Room = new Room(this.h, routes, urls, code, scope !== 'local' && !!options.stun, {
      change: () => {
        if (room !== this.room) return
        if (room.nodes.every((n) => n.failed) && this.current && this.current.phase !== 'connecting')
          this.cancel('发现服务已断开，请重新寻找。')
        else this.update()
      },
      expired: () => {
        if (room === this.room) {
          this.stop()
          this.note('本次寻找已结束，已建立的直连不受影响。')
        }
      },
      offline: (pub) => {
        if (this.room === room && this.current?.peer.pub === pub && this.current.phase !== 'connecting')
          this.cancel('对方已停止寻找。')
      },
      receive: async (peer, msg) => {
        if (room === this.room) await this.receive(peer, msg)
      },
    })
    this.room = room
    room.open()
    this.update()
  }
  stop() {
    this.generation++
    this.cancel()
    const room = this.room
    this.room = undefined
    room?.close()
    this.seen.clear()
  }
  private install(
    peer: Beacon,
    call: string,
    deadline: number,
    phase: 'waiting' | 'incoming',
    stun: boolean,
  ) {
    const c: Call = { call, peer, deadline, phase, stun }
    this.current = c
    c.timer = window.setTimeout(
      () => {
        if (this.current === c) this.cancel('本次申请已超时，请重新联系。')
      },
      Math.max(0, deadline * 1000 - Date.now()),
    )
    return c
  }
  private send(c: Call, op: Packet['op'], data = '') {
    if (c.stun && (op === 'request' || op === 'accept')) data = 'stun'
    return !!this.room?.send(c.peer, { op, call: c.call, deadline: c.deadline, data })
  }
  private end(c: Call, message: string, notify = false) {
    if (this.current !== c) return
    this.current = undefined
    clearTimeout(c.timer)
    clearInterval(c.retry)
    if (notify) this.send(c, 'cancel')
    if (c.direct && this.h.pending === c.direct) c.direct.close(message)
    this.note(message)
  }
  cancel(reason = '已取消本次连接') {
    if (this.current) this.end(this.current, reason, true)
  }
  directEnded(d: Direct, reason?: string) {
    const c = this.current
    if (!c || c.direct !== d) {
      if (d === this.recent) {
        this.recent = undefined
        if (!c) this.info = ''
      }
      return
    }
    if (!reason) this.recent = d
    this.end(
      c,
      reason ? '直连未成功，请检查网络后重新申请。' : '已核验身份，双方可以聊天或申请登岛。',
      !!reason,
    )
    if (!reason && this.room?.scope === 'invite') {
      this.stop()
      this.update()
    }
  }
  request(pub: string) {
    const peer = this.room?.peers.get(pub)
    if (!peer || !this.room?.enabled || !this.h.compatible(peer) || this.h.peers.has(peer.islandId))
      throw new Error('对方已离开或已经连接。')
    if (this.current || this.busy) throw new Error('请先结束本次联系。')
    this.info = ''
    const c = this.install(peer, nonce(), nowSeconds() + callSeconds, 'waiting', this.room.stun)
    if (!this.send(c, 'request')) return this.cancel('无法发出申请，请检查连接。')
    this.h.metrics.signal.requests++
    // A fast click can precede the other browser's first verified beacon.
    let retries = 0
    c.retry = window.setInterval(() => {
      if (this.current !== c || c.phase !== 'waiting' || ++retries > 2) return clearInterval(c.retry)
      this.send(c, 'request')
    }, 3000)
    this.note('已申请直连，等待对方同意。')
  }
  decide(yes: boolean, call: string) {
    const c = this.current
    if (!c || c.phase !== 'incoming' || call !== c.call) throw new Error('这次申请已结束。')
    if (!yes) {
      this.send(c, 'decline')
      return this.end(c, '已婉拒本次申请。')
    }
    if (
      this.busy ||
      !this.h.compatible(c.peer) ||
      this.h.peers.has(c.peer.islandId) ||
      !this.send(c, 'accept')
    )
      return this.cancel('申请已失效，请重新联系。')
    c.phase = 'accepted'
    this.note('已同意，正在自动交换连接信息。')
  }
  private async receive(peer: Beacon, msg: Packet) {
    const { op, call, deadline } = msg
    const now = nowSeconds()
    if (!this.room?.enabled || deadline <= now || !this.h.compatible(peer)) return
    const token = peer.pub + '/' + call
    for (const [id, until] of this.seen) if (until <= now) this.seen.delete(id)
    const c = this.current
    if (op === 'request') {
      if (this.seen.has(token) || this.seen.size >= 512) return
      this.seen.set(token, deadline)
      // Crossed requests converge on one prompt. Neither click counts as acceptance.
      if (c?.phase === 'waiting' && c.peer.pub === peer.pub) {
        if (this.room.pub < peer.pub) return
        this.current = undefined
        clearTimeout(c.timer)
        clearInterval(c.retry)
      }
      if (this.current || this.busy || this.h.peers.has(peer.islandId)) {
        this.room.send(peer, { ...msg, op: 'decline', data: '' })
        return
      }
      this.install(peer, call, deadline, 'incoming', this.room.stun && msg.data === 'stun')
      this.note(this.h.name(peer.islandId) + ' 申请直连，请到云港确认。')
      return
    }
    if (op === 'cancel' && this.seen.size < 512) this.seen.set(token, deadline)
    if (!c || peer.pub !== c.peer.pub || call !== c.call || deadline !== c.deadline) return
    if (op === 'cancel') return this.end(c, '对方取消了本次连接。')
    if (op === 'decline' && c.phase === 'waiting') return this.end(c, '对方正忙或婉拒了申请。')
    if (
      (op === 'accept' && c.phase === 'waiting') ||
      (op === 'offer' && c.phase === 'accepted') ||
      (op === 'answer' && c.phase === 'answer')
    ) {
      c.phase = 'gathering'
      clearInterval(c.retry)
      // ICE collection is asynchronous. Keep processing a remote cancellation meanwhile.
      void this.exchange(c, msg).catch(() => {
        if (this.current === c) this.cancel('无法核对连接信息或建立直连，请重新申请。')
      })
    }
  }
  private async exchange(c: Call, msg: Packet) {
    const room = this.room!
    const valid = () => this.current === c && room.enabled && c.deadline > nowSeconds()
    if (msg.op === 'accept') {
      c.stun = c.stun && msg.data === 'stun'
      const d = (c.direct = this.h.create('find', c.stun))
      this.note('对方已同意，正在建立直连。')
      const offer = await d.offer()
      if (!valid()) return
      c.phase = 'answer'
      if (!this.send(c, 'offer', offer)) this.cancel('发送提议失败。')
      return
    }
    const m = await readSignal(msg.data, this.h.me, worldId, c.stun)
    if (!valid()) return
    if (m.type !== msg.op || m.key !== c.peer.key || m.islandId !== c.peer.islandId || !this.h.compatible(m))
      return this.cancel('对方身份不符，已停止连接。')
    if (m.type === 'offer') {
      const d = (c.direct = this.h.create('find', c.stun))
      const answer = await d.connect(m)
      if (!valid()) return
      if (!this.send(c, 'answer', answer)) return this.cancel('发送应答失败。')
    } else await c.direct!.connect(m)
    if (!valid()) return
    c.phase = 'connecting'
    this.note('正在核验双方身份。')
  }
}
