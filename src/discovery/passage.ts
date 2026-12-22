import { signatureOK } from '../net/identity.ts'
import type { Event } from 'nostr-tools/pure'
import type { Harbor, Peer, Listener } from '../net/harbor.ts'
import { safeId } from '../ids.ts'
import {
  hash,
  head,
  matches,
  sized,
  utf8,
  exact,
  sign,
  verify,
  protocol,
  worldId,
  type Data,
  type Member,
} from '../net/protocol.ts'
import { nowSeconds } from '../relay/entry.ts'
import { checkEvent, readBeacon, routeFor, type Route } from './wire.ts'

export type Passage = { via: Peer; remote: Member; initial?: Event }
export type Invitation = Passage & { initial: Event; until: number; deadline: number }
type Decline = { op: 'decline'; pub: string; signature: string }
const refusal = (from: string, to: string, via: string, pub: string) => [
  protocol,
  worldId,
  'passage/1',
  'decline',
  from,
  to,
  via,
  pub,
]

// A one-hop introduction. Reuse paired discovery's signed beacons and encrypted
// packets. Pin the introducer in the topic so a beacon can't change routes.
export async function pathFor(me: Member, via: Member, remote: Member): Promise<Route> {
  const route = await routeFor(me, 'friends', remote)
  route.topic = await hash(utf8.encode(JSON.stringify(['passage/1', route.topic, via.key])))
  return route
}
export function carry(path: Passage, me: Member, event: Event | Decline) {
  return (
    path.via.link.active &&
    path.via.link.send({
      ...head('passage/1'),
      op: 'carry',
      from: me.key,
      islandId: me.islandId,
      to: path.remote.key,
      event,
    })
  )
}
export class Introductions {
  invite?: Invitation
  private seen = new Map<string, number>()
  private timer = 0
  private h: Harbor
  private update: Listener
  constructor(h: Harbor, update: Listener) {
    this.h = h
    this.update = update
  }
  clear() {
    this.invite = undefined
    clearTimeout(this.timer)
  }
  private expire(invite: Invitation) {
    clearTimeout(this.timer)
    this.timer = window.setTimeout(
      () => {
        if (this.invite !== invite) return
        this.clear()
        this.update('牵线申请已过期。')
      },
      Math.max(1, invite.until * 1000 - Date.now()),
    )
  }
  async decline(pub: string) {
    const invite = this.invite
    if (!invite || invite.initial.pubkey !== pub) return
    this.clear()
    const h = this.h
    const signature = await sign(h.me, refusal(h.me.key, invite.remote.key, invite.via.other.key, pub))
    if (this.active && invite.until > nowSeconds() && h.compatible(invite.remote))
      carry(invite, h.me, { op: 'decline', pub, signature })
  }
  stop(p?: Peer) {
    if (!p || this.invite?.via === p) this.clear()
    if (this.h.finder.room?.passage && (!p || this.h.finder.room.passage.via === p)) {
      this.h.finder.stop()
      this.h.finder.info = '介绍人已离开，连接申请已结束。'
    }
  }
  get active() {
    return this.h.mode !== 'closed' && !this.h.shop.watching
  }
  async receive(p: Peer, m: Data) {
    const h = this.h
    if (
      !this.active ||
      !p.link.active ||
      !matches(m, 'passage/1', 'op from islandId to event') ||
      !safeId(m.islandId) ||
      !sized(m.from, 32) ||
      !sized(m.to, 32) ||
      m.from === m.to ||
      h.logbook.blocked.has(m.from) ||
      h.logbook.blocked.has(m.to)
    )
      return
    // A carrier never forwards a forwarded message or resolves a URL. It can
    // only address a second already authenticated, consenting game session.
    if (m.op === 'carry') {
      if (
        !h.logbook.introduced ||
        p.other.key !== m.from ||
        p.other.islandId !== m.islandId ||
        m.to === h.me.key
      )
        return
      const dest = h.byKey(m.to)
      if (dest?.link.active && dest.link.features.includes('passage/1'))
        dest.link.send({ ...m, op: 'arrive' })
      return
    }
    if (m.op !== 'arrive' || m.to !== h.me.key || m.from === p.other.key) return
    const remote = { key: m.from, islandId: m.islandId }
    if (!h.compatible(remote) || h.peers.has(remote.islandId)) return
    const f = h.finder
    const room = f.room
    if (room?.passage) {
      const route = room.passage
      if (route.via !== p || route.remote.key !== remote.key || route.remote.islandId !== remote.islandId)
        return
      const event = m.event
      if (exact(event, 'op pub signature') && event.op === 'decline') {
        if (
          route.initial ||
          room.peers.size ||
          f.current ||
          event.pub !== room.pub ||
          !signatureOK(event.signature)
        )
          return
        const ok = await verify(
          remote.key,
          refusal(remote.key, h.me.key, p.other.key, room.pub),
          event.signature,
        )
        if (ok && f.room === room && !room.peers.size && !f.current) {
          f.stop()
          f.info = '对方婉拒了本次牵线。'
          this.update(f.info)
        }
        return
      }
      room.arrive(event)
      return
    }
    if (h.mode !== 'open' || !h.logbook.introduced || !f.canIntroduce) return
    const pending = this.invite
    if (
      pending &&
      (pending.via !== p || pending.remote.key !== remote.key || pending.remote.islandId !== remote.islandId)
    )
      return
    const now = nowSeconds()
    for (const [pub, until] of this.seen) if (until <= now) this.seen.delete(pub)
    if (!pending && (this.seen.size >= 128 || !h.flood.allow(p.other.key, 'knock'))) return
    const route = await pathFor(h.me, p.other, remote)
    const e = checkEvent(m.event, now, '', new Set([route.topic]), () => false)
    if (!e || (pending ? pending.initial.pubkey !== e.pubkey : this.seen.has(e.pubkey))) return
    const beacon = await readBeacon(e, route).catch(() => undefined)
    if (
      !beacon ||
      !p.link.active ||
      !this.active ||
      !h.compatible(remote) ||
      this.invite !== pending ||
      f.room !== room ||
      !f.canIntroduce ||
      h.mode !== 'open' ||
      !h.logbook.introduced
    )
      return
    if (pending) {
      if (beacon.op === 'bye') {
        this.clear()
        this.update('对方已取消牵线。')
      } else if (beacon.until > pending.until) {
        pending.initial = e
        pending.until = Math.min(pending.deadline, beacon.until)
        this.expire(pending)
      }
      return
    }
    if (beacon.op !== 'here') return
    this.seen.set(e.pubkey, now + 180)
    this.invite = { via: p, remote, initial: e, until: beacon.until, deadline: now + 120 }
    this.expire(this.invite)
    this.update('有人请朋友牵线，请到云港核对。')
  }
}
