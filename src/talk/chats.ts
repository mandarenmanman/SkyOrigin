import {
  checkLetter,
  direct,
  letter,
  owner,
  roomId,
  type Pair,
  type GroupState,
  type Letter,
} from './message.ts'
import type { Identity, Member } from '../net/protocol.ts'

export type ChatPeer = {
  other: Member
  link: { active: boolean; features: string[]; binding: Pair; send: (m: object) => boolean }
}
type Pending = { m: Letter; peer: ChatPeer }
type DM = { room: string; peer: ChatPeer; lines: Letter[]; seen: Set<string> }
export type Circle = {
  state: GroupState
  mine: string
  stops: Letter[]
  conflict?: GroupState
  end?: Letter
  seen: string[]
}
export type History = { groups: Circle[] }
const joinId = (g: Circle, k: string) => g.state.body[1].find((p) => p[0] === k)?.[1]
const blocked = (g: Circle, k: string, id: string) =>
  g.stops.some((m) =>
    m.op === 'remove' ? m.body[0] === k && m.body[1] === id : m.from === k && m.body === id,
  )
export function member(g: Circle, k: string) {
  const id = joinId(g, k)
  return !!id && !g.end && !g.conflict && !blocked(g, k, id)
}
const directId = (m: Letter) => m.from + ':' + m.id
export class Chats {
  private me: Identity
  private peers: Map<string, ChatPeer>
  private persist: (data: History) => Promise<unknown>
  private notify: (message?: string) => void
  private received = new WeakMap<ChatPeer, Map<string, string>>()
  private pending = new Map<string, Pending>()
  private accepted = new Map<string, Pending>()
  private invitesSeen = new WeakMap<ChatPeer, Set<string>>()
  private queue = Promise.resolve()
  inbox = new Map<string, Pending>()
  dms = new Map<string, DM>()
  groups = new Map<string, Circle>()
  texts = new Map<string, Letter[]>()
  unread = new Set<string>()
  constructor(
    me: Identity,
    peers: Map<string, ChatPeer>,
    persist: (data: History) => Promise<unknown>,
    notify: (message?: string) => void,
  ) {
    this.me = me
    this.peers = peers
    this.persist = persist
    this.notify = notify
  }
  async restore(data?: History) {
    for (const g of data?.groups ?? []) {
      if (
        g.state?.op !== 'state' ||
        !(await checkLetter(g.state)) ||
        !Array.isArray(g.stops) ||
        !Array.isArray(g.seen)
      )
        continue
      if (g.end && (!(await checkLetter(g.end)) || g.end.op !== 'end' || g.end.room !== g.state.room))
        continue
      if (
        g.conflict &&
        (!(await checkLetter(g.conflict)) || g.conflict.room !== g.state.room || g.conflict.op !== 'state')
      )
        continue
      if (
        !(
          await Promise.all(
            g.stops.map(
              (m) =>
                ['remove', 'leave'].includes(m.op) &&
                m.type === 'group/1' &&
                m.room === g.state.room &&
                checkLetter(m),
            ),
          )
        ).every(Boolean)
      )
        continue
      this.groups.set(g.state.room, g)
    }
  }
  private save() {
    return this.persist({ groups: [...this.groups.values()] })
  }
  serialize<T>(fn: () => Promise<T>) {
    const result = this.queue.then(fn)
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  private linked(type: string) {
    return [...this.peers.values()].filter((p) => p.link.active && p.link.features.includes(type))
  }
  private ready(g: Circle, p: ChatPeer) {
    return this.active(g) && member(g, p.other.key) && this.received.get(p)?.get(g.state.room) === g.state.id
  }
  active(g: Circle) {
    return member(g, this.me.key) && joinId(g, this.me.key) === g.mine
  }
  neighbors(g: Circle) {
    return this.linked('group/1').filter((p) => this.ready(g, p))
  }
  private sync(g: Circle, p: ChatPeer) {
    const key = p.other.key
    if (!p.link.active || !p.link.features.includes('group/1')) return
    const joined = joinId(g, key)
    if (g.end) {
      if (joined) p.link.send(g.end)
      return
    }
    if (!member(g, key)) {
      for (const m of g.stops) if (m.op === 'remove' && m.body[0] === key) p.link.send(m)
      return
    }
    if (this.active(g)) p.link.send(g.state)
    for (const m of g.stops) if (this.active(g) || m.from === this.me.key) p.link.send(m)
  }
  connected(p: ChatPeer) {
    this.received.set(p, new Map())
    this.invitesSeen.set(p, new Set())
    for (const g of this.groups.values()) this.sync(g, p)
  }
  disconnect(p: ChatPeer) {
    for (const map of [this.pending, this.inbox, this.accepted])
      for (const [id, v] of map) if (v.peer === p) map.delete(id)
    this.dms.delete(p.other.key)
    this.unread.delete(p.other.key)
    this.received.delete(p)
    this.invitesSeen.delete(p)
  }
  invited(p: ChatPeer, room?: string) {
    return [...this.pending.values()].some(
      (i) => i.peer === p && (room ? i.m.room === room : i.m.type === 'chat/1'),
    )
  }
  async invite(p: ChatPeer, room?: string) {
    if (!p.link.active || this.invited(p, room)) return
    const g = room ? this.groups.get(room) : undefined
    if (room && (!g || g.state.from !== this.me.key || !this.active(g) || member(g, p.other.key)))
      throw new Error('无法邀请这位朋友')
    if (!room && this.dms.has(p.other.key)) return
    const m = await letter(
      this.me,
      room ?? roomId(this.me.key),
      'invite',
      g?.state.body[0] ?? 'dm',
      g?.state.rev,
      p.other.key,
      p.link.binding,
    )
    if (!p.link.features.includes(m.type) || !p.link.send(m)) throw new Error('需要双方支持并保持直连。')
    this.pending.set(m.id, { m, peer: p })
  }
  async respond(id: string, yes: boolean) {
    const value = this.inbox.get(id)
    if (!value) return
    const { m, peer: p } = value
    const reply = await letter(
      this.me,
      m.room,
      yes ? 'accept' : 'decline',
      m.id,
      m.rev,
      m.from,
      p.link.binding,
    )
    if (!p.link.send(reply)) throw new Error('邀请已断开。')
    this.inbox.delete(id)
    if (!yes) return
    if (m.type === 'chat/1') this.beginDM(p, m.room)
    else this.accepted.set(m.room, { m: reply, peer: p })
  }
  private beginDM(p: ChatPeer, room: string) {
    this.dms.set(p.other.key, { room, peer: p, lines: [], seen: new Set() })
  }
  async dm(key: string, text: string, leave = false) {
    const session = this.dms.get(key)
    if (!session) throw new Error('请先建立私聊。')
    const m = await letter(
      this.me,
      session.room,
      leave ? 'leave' : 'text',
      text,
      undefined,
      key,
      session.peer.link.binding,
    )
    if (!session.peer.link.send(m)) throw new Error('直连已断开')
    if (leave) {
      this.dms.delete(key)
      this.unread.delete(key)
    } else {
      session.lines.push(m)
      if (session.lines.length > 150) session.lines.shift()
    }
  }
  private async directMessage(p: ChatPeer, m: Letter) {
    const key = p.other.key
    if (m.to !== this.me.key || m.from !== key) return
    if (m.op === 'invite') {
      const seen = this.invitesSeen.get(p)
      if (!seen || seen.has(m.id) || this.inbox.size >= 64) return
      seen.add(m.id)
      if (m.type === 'chat/1') {
        if (this.dms.has(key)) return
        // Simultaneous invitations converge on the lexicographically smaller room.
        for (const [id, inv] of this.pending)
          if (inv.peer === p && inv.m.type === 'chat/1') {
            if (inv.m.room < m.room) return
            this.pending.delete(id)
          }
      } else {
        const g = this.groups.get(m.room)
        if (g && (g.end || this.active(g) || g.state.rev > m.rev!)) return
      }
      if (
        [...this.inbox.values()].some(
          (i) => i.peer === p && (m.type === 'chat/1' ? i.m.type === m.type : i.m.room === m.room),
        )
      )
        return
      this.inbox.set(m.id, { m, peer: p })
      this.notify('收到聊天邀请，可在云港查看。')
      return
    }
    if (m.op === 'accept' || m.op === 'decline') {
      const pending = this.pending.get(m.body as string)
      if (
        !pending ||
        p !== pending.peer ||
        m.type !== pending.m.type ||
        m.room !== pending.m.room ||
        m.rev !== pending.m.rev
      )
        return
      this.pending.delete(pending.m.id)
      if (m.op === 'decline') {
        this.notify('朋友婉拒了邀请。')
        return
      }
      if (m.type === 'chat/1') this.beginDM(p, m.room)
      else {
        const g = this.groups.get(m.room)
        if (!g || !this.active(g) || g.state.from !== this.me.key || member(g, m.from)) return
        const members = this.roster(g).filter(([k]) => k !== m.from)
        members.push([m.from, m.id])
        await this.updateState(g, g.state.body[0], members)
      }
      this.notify('朋友接受了邀请。')
      return
    }
    const dm = this.dms.get(key)
    if (!dm || dm.room !== m.room || p !== dm.peer || dm.seen.has(m.id)) return
    if (m.op === 'leave') {
      this.dms.delete(key)
      this.unread.delete(key)
      this.notify('私聊已结束。')
    }
    if (m.op === 'text') {
      dm.seen.add(m.id)
      dm.lines.push(m)
      if (dm.lines.length > 150) dm.lines.shift()
      this.unread.add(key)
      this.notify('收到私聊消息')
    }
  }
  private roster(g: Circle) {
    return g.state.body[1].filter(([key, id]) => !blocked(g, key, id))
  }
  private async updateState(g: Circle, name: string, members: Pair[]) {
    const state = (await letter(
      this.me,
      g.state.room,
      'state',
      [name, members],
      g.state.rev + 1,
    )) as GroupState
    g.state = state
    g.conflict = undefined
    await this.save()
    for (const p of this.linked('group/1')) this.sync(g, p)
  }
  async create(name: string) {
    const room = roomId(this.me.key)
    const mine = room.split('.')[1]
    const state = (await letter(this.me, room, 'state', [name, [[this.me.key, mine]]], 1)) as GroupState
    this.groups.set(room, { state, mine, stops: [], seen: [] })
    await this.save()
    return room
  }
  private remember(g: Circle, m: Letter) {
    const room = g.state.room
    const lines = this.texts.get(room) ?? []
    lines.push(m)
    if (lines.length > 150) lines.shift()
    this.texts.set(room, lines)
    g.seen.push(directId(m))
  }
  async speak(room: string, text: string) {
    const g = this.groups.get(room)
    if (!g || !this.active(g)) throw new Error('尚未核准本群名单。')
    const destinations = this.neighbors(g)
    if (!destinations.length) throw new Error('暂无直连且已同步名单的群友。')
    const m = await letter(this.me, room, 'text', [g.state.id, text], g.state.rev)
    this.remember(g, m)
    await this.save()
    for (const p of destinations) p.link.send(m)
  }
  async manage(room: string, op: 'rename' | 'remove' | 'leave' | 'end', arg = '') {
    const g = this.groups.get(room)
    if (!g || g.end) throw new Error('群聊已结束')
    const host = owner(room) === this.me.key
    if (op === 'leave' ? host || !this.active(g) : !host) throw new Error('无权修改群资料')
    if (op === 'rename') return this.updateState(g, arg, this.roster(g))
    const roster = this.roster(g)
    if (op === 'remove') {
      const removed = roster.find(([k]) => k === arg)
      if (!removed || arg === this.me.key) return
      const m = await letter(this.me, room, 'remove', removed, g.state.rev + 1)
      g.stops.push(m)
      await this.updateState(g, g.state.body[0], this.roster(g))
    } else {
      const m = await letter(
        this.me,
        room,
        op,
        op === 'end' ? '' : g.mine,
        g.state.rev + (op === 'end' ? 1 : 0),
      )
      if (op === 'end') g.end = m
      else g.stops.push(m)
      this.texts.delete(room)
      this.unread.delete(room)
      await this.save()
      for (const p of this.linked('group/1')) if (roster.some(([k]) => k === p.other.key)) p.link.send(m)
    }
  }
  private async state(p: ChatPeer, m: GroupState, g?: Circle) {
    const room = m.room
    const acceptance = this.accepted.get(room)
    const mine = m.body[1].find(([k]) => k === this.me.key)?.[1]
    const hop = p.other.key
    const remote = m.body[1].find(([k]) => k === hop)?.[1]
    if (!remote || g?.end || (g && blocked(g, hop, remote))) return
    if (!g || (!this.active(g) && !g.conflict)) {
      if (
        !mine ||
        !acceptance ||
        acceptance.peer !== p ||
        mine !== acceptance.m.id ||
        m.from !== hop ||
        (g && m.rev <= g.state.rev)
      )
        return
      this.accepted.delete(room)
      g = { state: m, mine, stops: g?.stops ?? [], seen: g?.seen ?? [] }
      this.groups.set(room, g)
    } else {
      if (!member(g, hop) && hop !== m.from) return
      if (m.rev < g.state.rev) return
      if (m.rev === g.state.rev) {
        if (m.id !== g.state.id || JSON.stringify(m.body) !== JSON.stringify(g.state.body)) {
          g.conflict = m
          await this.save()
          this.notify('同版名单冲突，已暂停群聊。')
          return
        }
        this.received.get(p)?.set(room, m.id)
        this.notify()
        return
      }
      if (mine && mine !== g.mine) return
      g.state = m
      g.conflict = undefined
    }
    this.received.get(p)?.set(room, m.id)
    await this.save()
    for (const link of this.linked('group/1')) this.sync(g, link)
    this.notify('群成员名单已更新。')
  }
  async receive(p: ChatPeer, input: unknown) {
    const [mine, theirs] = p.link.binding
    if (!(await checkLetter(input, [theirs, mine])) || !p.link.active) return
    const m = input as Letter
    if (!p.link.features.includes(m.type)) return
    if (direct(m)) return this.directMessage(p, m)
    const room = m.room,
      g = this.groups.get(room)
    if (m.op === 'state') return this.state(p, m as GroupState, g)
    if (!g || g.end) return
    const hop = p.other.key
    if (m.op === 'text') {
      if (
        !this.ready(g, p) ||
        !member(g, m.from) ||
        m.rev !== g.state.rev ||
        m.body[0] !== g.state.id ||
        g.seen.includes(directId(m))
      )
        return
      this.remember(g, m)
      await this.save()
      for (const target of this.neighbors(g))
        if (target !== p && target.other.key !== m.from) target.link.send(m)
      this.unread.add(room)
      this.notify('收到群聊消息')
      return
    }
    if (!joinId(g, hop) && hop !== g.state.from) return
    if (m.op === 'end') {
      if (m.rev! <= g.state.rev) return
      g.end = m
    } else {
      if (g.stops.some((x) => x.from === m.from && x.id === m.id)) return
      if (m.op === 'leave' && joinId(g, m.from) !== m.body) return
      if (m.op === 'remove' && joinId(g, m.body[0]) !== m.body[1] && m.rev! < g.state.rev) return
      g.stops.push(m)
    }
    if (!this.active(g)) {
      this.texts.delete(room)
      this.unread.delete(room)
    }
    await this.save()
    for (const target of this.linked('group/1')) {
      if (target === p) continue
      if (joinId(g, target.other.key) && (m.op === 'end' || member(g, target.other.key))) target.link.send(m)
    }
    if (m.op === 'leave' && g.state.from === this.me.key)
      await this.updateState(g, g.state.body[0], this.roster(g))
    this.notify('群成员资格已更新。')
  }
}
