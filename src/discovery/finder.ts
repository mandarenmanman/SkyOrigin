import { checkExpiry, compatibleTurn, turnChoice, turnLimitHint, type TurnAccess } from '../net/turn.ts'
import type { Harbor, Listener } from '../net/harbor.ts'
import { readSignal, type Direct } from '../net/direct.ts'
import { nonce, worldId, type Member } from '../net/protocol.ts'
import { nowSeconds } from '../relay/entry.ts'
import { callSeconds, type Scope } from './mode.ts'
import { routeFor, reunionRoute, type Beacon, type Packet, type Route } from './wire.ts'
import { publicURLs, localURL } from './transport.ts'
import { pathFor, type Passage } from './passage.ts'
import { Room } from './room.ts'

type ReturnPlan = {
  secret: Uint8Array
  link: Direct
  peer: Member
  until: number
  turn?: TurnAccess
  stun: boolean
  urls: string[]
  dialing: boolean
  timer: number
}
type Call = {
  call: string
  deadline: number
  peer: Beacon
  stun: boolean
  turn?: TurnAccess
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
  private plan?: ReturnPlan
  get redialing() {
    return !!this.plan?.dialing
  }
  get armed() {
    return this.plan && !this.plan.dialing ? this.plan.peer.islandId : undefined
  }
  canResume(d: Direct) {
    const p = this.plan
    return !!(
      p &&
      p.link === d &&
      !p.dialing &&
      !this.busy &&
      !this.current &&
      !this.room &&
      p.until > nowSeconds()
    )
  }
  private forget() {
    clearTimeout(this.plan?.timer)
    this.plan?.secret.fill(0)
    this.plan = undefined
  }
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
    options: {
      urls?: string
      code?: string
      ids?: string[]
      stun?: boolean
      creator?: boolean
      turn?: TurnAccess
      reconnect?: boolean
    } = {},
  ) {
    if (this.busy || this.current || this.room) throw new Error('请先开放云港并结束上次联系。')
    checkExpiry(options.turn)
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
    this.forget()
    this.h.introductions?.clear()
    this.open(
      routes,
      urls,
      code,
      scope !== 'local' && !!options.stun,
      options.turn,
      scope !== 'local' && !!options.reconnect,
    )
  }
  // Listening in discovery does not reserve a call. Never displace a live
  // negotiation, a private pairing code, another introduction or a redial.
  get canIntroduce() {
    return (
      !this.busy && !this.current && !this.redialing && !this.room?.passage && this.room?.scope !== 'invite'
    )
  }
  async through(path: Passage, stun: boolean, turn?: TurnAccess) {
    const can = () =>
      this.canIntroduce &&
      path.via.link.active &&
      path.via.link.features.includes('passage/1') &&
      this.h.compatible(path.remote) &&
      !this.h.peers.has(path.remote.islandId) &&
      (!path.initial ||
        (this.h.introductions.invite === path && this.h.mode === 'open' && this.h.logbook.introduced))
    if (!can()) throw Error('牵线已失效或另有联系进行中，请先核对云港申请。')
    checkExpiry(turn)
    const gen = ++this.generation
    const route = await pathFor(this.h.me, path.via.other, path.remote)
    if (gen !== this.generation || !can()) throw Error('这次牵线已结束。')
    // Only a confirmed request switches rooms. Established links belong to
    // Harbor and remain open, including the one carrying the introduction.
    this.stop()
    this.h.introductions.clear()
    this.open([route], [], '', stun, turn, false, nowSeconds() + 120, path)
  }
  private open(
    routes: Route[],
    urls: string[],
    code: string,
    probe: boolean,
    turn?: TurnAccess,
    reconnect = false,
    until?: number,
    passage?: Passage,
  ) {
    this.seen.clear()
    this.info = this.redialing ? '网络中断，正在重新联系原来的朋友…' : ''
    const room: Room = new Room(
      this.h,
      routes,
      urls,
      code,
      probe,
      {
        change: () => {
          if (room !== this.room) return
          if (passage && !passage.initial && !this.current && !this.busy && room.peers.size && !this.info) {
            const peer = [...room.peers.values()][0]
            if (peer && this.h.compatible(peer) && !this.h.peers.has(peer.islandId)) this.request(peer.pub)
          }
          if (!passage && room.nodes.every((n) => n.failed) && this.current?.phase !== 'connecting') {
            if (this.redialing) return this.stopRedial('重连节点不可用，请重新寻找。')
            if (this.current) return this.cancel('发现服务已断开，请重新寻找。')
          }
          this.dial()
          this.update()
        },
        expired: () => {
          if (room === this.room) {
            if (this.redialing) return this.stopRedial('重连已超时，请重新寻找。')
            this.stop()
            this.note('本次寻找已结束，已建立的连接不受影响。')
          }
        },
        offline: (pub) => {
          if (this.room === room && this.current?.peer.pub === pub && this.current.phase !== 'connecting')
            this.cancel('对方已停止寻找。')
        },
        receive: async (peer, msg) => {
          if (room === this.room) await this.receive(peer, msg)
        },
      },
      turn,
      reconnect,
      until,
      passage,
    )
    this.room = room
    room.open()
    this.update()
  }
  private stopRedial(reason: string) {
    this.stop()
    this.note(reason)
  }
  private dial() {
    const p = this.plan,
      room = this.room
    if (!p?.dialing || !room?.connected || this.current || this.busy || this.h.me.key >= p.peer.key) return
    const peer = [...room.peers.values()].find((v) => v.key === p.peer.key && v.islandId === p.peer.islandId)
    if (peer) {
      try {
        this.request(peer.pub)
      } catch {
        this.stopRedial('未能发起重连，请重新寻找。')
      }
    }
  }
  private async returnTo(p: ReturnPlan) {
    // Allow Harbor to remove the old peer and all visit permissions first.
    const route = await reunionRoute(this.h.me, p.peer, p.link.binding, p.secret)
    p.secret.fill(0)
    if (this.plan !== p) {
      route.secret.fill(0)
      return
    }
    if (
      this.busy ||
      this.current ||
      this.room ||
      !this.h.compatible(p.peer) ||
      this.h.peers.has(p.peer.islandId) ||
      nowSeconds() >= p.until
    ) {
      route.secret.fill(0)
      return this.stopRedial('无法继续重连，请重新寻找。')
    }
    try {
      checkExpiry(p.turn)
      this.open(
        [{ ...route, fastReturn: p.link.features?.includes('resume-fast/1') }],
        p.urls,
        '',
        p.stun,
        p.turn,
        true,
        Math.min(p.until, nowSeconds() + 75),
      )
    } catch (error) {
      route.secret.fill(0)
      throw error
    }
  }
  private arm(d: Direct, c: Call, room: Room) {
    const until = Math.min(this.plan?.until ?? room.until, c.turn?.expires ?? Infinity)
    const urls = room.nodes.map((n) => n.url)
    this.stop()
    if (!d.other || until <= nowSeconds()) return
    const secret = d.takeReunionKey()
    if (!secret) return
    const plan: ReturnPlan = {
      secret,
      link: d,
      peer: d.other,
      urls,
      turn: c.turn,
      stun: c.stun,
      dialing: false,
      until,
      timer: window.setTimeout(
        () => {
          if (this.plan !== plan) return
          if (plan.dialing) this.stopRedial('自动重连已到期，请重新寻找。')
          else {
            this.forget()
            this.update()
          }
        },
        Math.max(0, until * 1000 - Date.now()),
      ),
    }
    this.plan = plan
  }
  stop() {
    this.generation++
    this.forget()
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
    turn?: TurnAccess,
  ) {
    const c: Call = { call, peer, deadline, phase, stun, turn }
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
    const mode = c.turn?.mode ?? (c.stun ? 'stun' : '')
    if (op === 'request' || op === 'accept') data = mode
    return !!this.room?.send(c.peer, {
      op,
      call: c.call,
      deadline: c.deadline,
      data,
      ...(op === 'approved' || op === 'resume' ? { mode } : {}),
    })
  }
  private end(c: Call, message: string, notify = false) {
    if (this.current !== c) return
    this.current = undefined
    clearTimeout(c.timer)
    clearInterval(c.retry)
    if (notify) this.send(c, 'cancel')
    if (c.direct && this.h.pending === c.direct) c.direct.close(message)
    if (this.redialing && !c.direct?.active) this.stop()
    if (this.room?.passage && !c.direct?.active) this.stop()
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
      const p = this.plan
      if (p?.link === d && !p.dialing) {
        if (!d.interrupted || !this.canResume(d)) this.forget()
        else {
          p.dialing = true
          void this.returnTo(p).catch(() => {
            if (p === this.plan) this.stopRedial('未能恢复连接，请重新寻找。')
          })
        }
      }
      return
    }
    if (!reason) this.recent = d
    const path = d.trace.path
    const problem = path.turn
      ? '连接未成功，请检查双方的 TURN 服务和凭据，或查看「连接诊断」。'
      : path.probe && path.localMapping && path.remoteMapping && d.trace.failure === '通道未建立'
        ? '直连未成功。双方都有映射地址，但通道未打通。请换个网络重试。'
        : '直连未成功，请在航图的「连接诊断」查看详情。'
    const restored = !reason && this.redialing
    if (restored) path.reconnected = true
    this.end(
      c,
      reason
        ? problem
        : restored
          ? '已自动重连并核验身份，请重新申请登岛。'
          : '已核验身份，双方可以聊天或申请登岛。',
      !!reason,
    )
    if (!reason && this.room) {
      if (this.room.reconnect && d.features.includes('resume/1')) this.arm(d, c, this.room)
      else if (this.room.passage || this.room.scope === 'invite' || this.redialing) this.stop()
      this.update()
    }
  }
  request(pub: string) {
    const peer = this.room?.peers.get(pub)
    if (!peer || !this.room?.enabled || !this.h.compatible(peer) || this.h.peers.has(peer.islandId))
      throw new Error('对方已离开或已经连接。')
    if (this.current || this.busy) throw new Error('请先结束本次联系。')
    this.info = ''
    checkExpiry(this.room.turn)
    const c = this.install(
      peer,
      nonce(),
      nowSeconds() + callSeconds,
      'waiting',
      this.room.stun,
      this.room.turn,
    )
    if (this.redialing && peer.compact) {
      // Only the elected caller on the previous session's private return
      // route may omit request/accept. Both parties opted in on that link.
      if (!this.plan || this.plan.peer.key !== peer.key || this.h.me.key >= peer.key)
        return this.cancel('重连身份不符。')
      this.h.metrics.signal.requests++
      return this.beginOffer(c, 'resume')
    }
    if (!this.send(c, 'request')) return this.cancel('无法发出申请，请检查连接。')
    this.h.metrics.signal.requests++
    // A fast click can precede the other browser's first verified beacon.
    let retries = 0
    c.retry = window.setInterval(
      () => {
        if (this.current !== c || c.phase !== 'waiting' || ++retries > (peer.compact ? 1 : 2))
          return clearInterval(c.retry)
        this.send(c, 'request')
      },
      peer.compact ? 8500 : 3000,
    )
    this.note(
      this.redialing
        ? '正在重连，等待原来的朋友响应。'
        : c.turn
          ? '已申请连接，等待对方确认使用 TURN。'
          : '已申请直连，等待对方同意。',
    )
  }
  decide(yes: boolean, call: string) {
    const c = this.current
    if (!c || c.phase !== 'incoming' || call !== c.call) throw new Error('这次申请已结束。')
    if (!yes) {
      this.send(c, 'decline')
      return this.end(c, '已婉拒本次申请。')
    }
    if (c.turn?.expires !== undefined && c.turn.expires <= nowSeconds())
      return this.cancel('TURN 配置已过期，请获取新配置并重新寻找。')
    if (this.busy || !this.h.compatible(c.peer) || this.h.peers.has(c.peer.islandId))
      return this.cancel('申请已失效，请重新联系。')
    // Start collecting addresses only AFTER consent. The signed offer also
    // carries the agreed route, saving a separate encrypted acceptance.
    if (c.peer.compact && !this.redialing) return this.beginOffer(c, 'approved')
    if (!this.send(c, 'accept')) return this.cancel('申请已失效，请重新联系。')
    c.phase = 'accepted'
    this.note(c.turn ? '已确认使用 TURN，正在交换连接信息。' : '已同意，正在自动交换连接信息。')
  }
  private exchangeFailed(c: Call) {
    if (this.current !== c) return
    this.cancel(
      c.turn
        ? (turnLimitHint(c.direct?.trace.path.turnLimit) ??
            'TURN 连接失败，请核对服务地址、传输方式和凭据有效期。')
        : '无法核对连接信息或建立直连，请重新申请。',
    )
  }
  private beginOffer(c: Call, op: 'approved' | 'resume' | 'offer') {
    c.phase = 'gathering'
    void this.offer(c, op).catch(() => this.exchangeFailed(c))
  }
  private async gather(c: Call, start: (link: Direct, ms?: number) => Promise<string>) {
    const plan = this.plan
    const room = this.room
    const remaining = () => Math.min(c.deadline, room?.until ?? 0, plan?.until ?? 0) - nowSeconds()
    const retry = plan?.dialing && c.turn?.mode === 'turn-only' && remaining() > 16
    const first = (c.direct = this.h.create('find', c.stun, c.turn))
    try {
      return await start(first, retry ? 6000 : undefined)
    } catch (error) {
      // A receive outage can strand the browser's first TURN transaction.
      // Replace only an unsigned, timed-out attempt on this same return route.
      if (
        !retry ||
        !first.relayTimedOut ||
        first.closed ||
        first.trace.path.turnLimit ||
        this.h.pending !== first ||
        c.direct !== first ||
        c.phase !== 'gathering' ||
        this.current !== c ||
        !plan?.dialing ||
        this.plan !== plan ||
        plan.peer.key !== c.peer.key ||
        plan.peer.islandId !== c.peer.islandId ||
        !room?.enabled ||
        this.room !== room ||
        remaining() <= 1
      )
        throw error
      checkExpiry(c.turn)
      c.direct = undefined
      first.close('中转地址收集超时，正在重试。')
      if (
        this.current !== c ||
        this.room !== room ||
        !room.enabled ||
        this.plan !== plan ||
        this.busy ||
        !this.h.compatible(c.peer) ||
        this.h.peers.has(c.peer.islandId)
      )
        throw error
      const next = (c.direct = this.h.create('find', c.stun, c.turn))
      this.note('正在重新申请中转地址。')
      return start(next)
    }
  }
  private async offer(c: Call, op: 'approved' | 'resume' | 'offer') {
    this.note(
      op === 'resume'
        ? '正在为原来的朋友重新建立连接。'
        : c.turn
          ? '双方已同意，正在申请 TURN 地址。'
          : '双方已同意，正在建立直连。',
    )
    const offer = await this.gather(c, (link, ms) => link.offer(ms))
    if (this.current !== c || !this.room?.enabled || c.deadline <= nowSeconds()) return
    c.phase = 'answer'
    if (!this.send(c, op, offer)) return this.cancel('发送提议失败。')
    if (op === 'resume') {
      // Separate relays can deliver an offer before the signed beacon.
      // Retry that same call once. Never allocate another TURN address.
      c.retry = window.setTimeout(() => {
        if (this.current === c && c.phase === 'answer') this.send(c, op, offer)
      }, 4000)
    }
  }
  private async receive(peer: Beacon, msg: Packet) {
    const { op, call, deadline } = msg
    const now = nowSeconds()
    if (!this.room?.enabled || deadline <= now || !this.h.compatible(peer)) return
    const p = this.plan
    if (p?.dialing && (p.peer.key !== peer.key || p.peer.islandId !== peer.islandId || now >= p.until)) return
    const token = peer.pub + '/' + call
    for (const [id, until] of this.seen) if (until <= now) this.seen.delete(id)
    const c = this.current
    if (op === 'resume') {
      if (
        !peer.compact ||
        !p?.dialing ||
        c ||
        this.busy ||
        this.h.me.key <= peer.key ||
        this.h.peers.has(peer.islandId) ||
        this.seen.has(token) ||
        this.seen.size >= 512 ||
        msg.mode !== (p.turn?.mode ?? (p.stun ? 'stun' : ''))
      )
        return
      this.seen.set(token, deadline)
      const accepted = this.install(peer, call, deadline, 'incoming', p.stun, p.turn)
      accepted.phase = 'gathering'
      void this.exchange(accepted, { ...msg, op: 'offer' }).catch(() => this.exchangeFailed(accepted))
      return
    }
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
      if (!!this.room.turn !== turnChoice(msg.data)) {
        this.room.send(peer, { ...msg, op: 'decline', data: '' })
        return this.note('双方的 TURN 选择不一致，请都启用或都关闭后重试。')
      }
      const turn = compatibleTurn(this.room.turn, msg.data)
      if (p?.dialing && (this.h.me.key < peer.key || msg.data !== (p.turn?.mode ?? (p.stun ? 'stun' : ''))))
        return
      this.install(peer, call, deadline, 'incoming', this.room.stun && msg.data === 'stun', turn)
      if (p?.dialing || this.room.passage?.initial?.pubkey === peer.pub) return this.decide(true, call)
      this.note(
        this.h.name(peer.islandId) +
          (turn ? ' 申请连接并使用 TURN，请到云港确认。' : ' 申请直连，请到云港确认。'),
      )
      return
    }
    if (op === 'cancel' && this.seen.size < 512) this.seen.set(token, deadline)
    if (!c || peer.pub !== c.peer.pub || call !== c.call || deadline !== c.deadline) return
    if (op === 'cancel')
      return this.end(
        c,
        c.turn
          ? '对方取消了连接，或未能使用 TURN。'
          : c.phase === 'connecting'
            ? '对方取消了连接，或对方未能建立直连。'
            : '对方取消了本次连接。',
      )
    if (op === 'decline' && c.phase === 'waiting')
      return this.end(
        c,
        c.turn ? '对方未接受连接。请确认双方都启用了 TURN 并使用新版游戏。' : '对方正忙或婉拒了申请。',
      )
    if (
      (op === 'approved' && !p?.dialing && peer.compact && c.phase === 'waiting') ||
      (op === 'accept' && c.phase === 'waiting') ||
      (op === 'offer' && c.phase === 'accepted') ||
      (op === 'answer' && c.phase === 'answer')
    ) {
      c.phase = 'gathering'
      clearInterval(c.retry)
      // ICE collection is asynchronous. Keep processing a remote cancellation meanwhile.
      void this.exchange(c, msg).catch(() => this.exchangeFailed(c))
    }
  }
  private async exchange(c: Call, msg: Packet) {
    const room = this.room!
    const valid = () => this.current === c && room.enabled && c.deadline > nowSeconds()
    if (msg.op === 'accept' || msg.op === 'approved') {
      const mode = msg.op === 'approved' ? msg.mode : msg.data
      if (this.redialing && mode !== (c.turn?.mode ?? (c.stun ? 'stun' : '')))
        return this.cancel('重连方式不一致。')
      if (!!c.turn !== turnChoice(mode) || (c.turn?.mode === 'turn-only' && mode !== 'turn-only'))
        return this.cancel('连接方式不一致，请核对双方的 TURN 选择。')
      c.turn = compatibleTurn(c.turn, mode)
      c.stun = !c.turn && c.stun && mode === 'stun'
      if (msg.op === 'accept') return this.beginOffer(c, 'offer')
      msg = { ...msg, op: 'offer' }
    }
    const m = await readSignal(msg.data, this.h.me, worldId, c.stun, c.turn?.mode)
    if (!valid()) return
    if (this.redialing && !m.services.includes('resume/1')) return this.cancel('对方已停止重连。')
    if (m.type !== msg.op || m.key !== c.peer.key || m.islandId !== c.peer.islandId || !this.h.compatible(m))
      return this.cancel('对方身份不符，已停止连接。')
    if (m.type === 'offer') {
      const answer = await this.gather(c, (link, ms) => link.connect(m, ms))
      if (!valid()) return
      if (!this.send(c, 'answer', answer)) return this.cancel('发送应答失败。')
    } else await c.direct!.connect(m)
    if (!valid()) return
    c.phase = 'connecting'
    this.note(c.turn ? '正在连接，通道建立后会自动核验身份。' : '正在尝试直连，通道建立后会自动核验身份。')
  }
}
