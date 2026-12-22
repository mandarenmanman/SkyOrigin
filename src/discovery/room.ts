import { type Event } from 'nostr-tools/pure'
import type { TurnAccess } from '../net/turn.ts'
import type { Harbor } from '../net/harbor.ts'
import { nowSeconds } from '../relay/entry.ts'
import { carry, type Passage } from './passage.ts'
import { LiveNode } from './transport.ts'
import {
  discoveryKeys,
  announce,
  checkEvent,
  seek,
  isSeek,
  deliver,
  openPacket,
  readBeacon,
  type Beacon,
  type Packet,
  type Route,
} from './wire.ts'
import { callSeconds, liveSeconds, type Scope } from './mode.ts'

type Hooks = {
  change: () => void
  offline: (pub: string) => void
  expired: () => void
  receive: (peer: Beacon, msg: Packet) => Promise<void>
}

export class Room {
  private readonly keys = discoveryKeys()
  readonly pub = this.keys.pub
  readonly passage?: Passage
  readonly scope: Scope
  readonly nodes: LiveNode[]
  readonly peers = new Map<string, Beacon>()
  readonly until: number
  readonly reconnect: boolean
  readonly code: string
  readonly stun: boolean
  turn?: TurnAccess
  private h: Harbor
  private routes: Map<string, Route>
  private topics: Set<string>
  private hooks: Hooks
  private seen = new Map<string, number>()
  private latest = new Map<string, { seq: number; until: number }>()
  private queued = 0
  private chain = Promise.resolve()
  private seq = 0
  private heartbeat = 0
  private timer = 0
  private replies = new Map<string, number>()
  private fullTimer = 0
  private compact = new Set<string>()
  private legacy = new Set<string>()
  private announced = new Set<string>()
  private stopped = false
  constructor(
    h: Harbor,
    routes: Route[],
    urls: string[],
    code: string,
    stun: boolean,
    hooks: Hooks,
    turn?: TurnAccess,
    reconnect = false,
    until = nowSeconds() + 600,
    passage?: Passage,
  ) {
    this.passage = passage
    this.until = until
    this.reconnect = reconnect
    this.h = h
    this.scope = routes[0].scope
    this.code = routes[0].creator ? code : ''
    this.turn = turn
    this.stun = !turn && stun
    this.routes = new Map(routes.map((r) => [r.topic, r]))
    this.topics = new Set(this.routes.keys())
    this.hooks = hooks
    this.nodes = urls.map(
      (url) =>
        new LiveNode(url, h.metrics, {
          enabled: () => this.enabled,
          ready: (node) => {
            this.hooks.change()
            this.broadcast(node)
          },
          change: () => {
            if (!this.stopped) this.hooks.change()
          },
          receive: (event) => this.enqueue(event),
        }),
    )
  }
  arrive(raw: unknown) {
    if (this.passage) this.enqueue(raw)
  }
  open() {
    if (this.passage) {
      if (this.passage.initial) this.enqueue(this.passage.initial)
      this.broadcast()
    }
    for (const n of this.nodes) n.open(this.pub, [...this.topics])
    this.timer = window.setInterval(() => this.tick(), 2000)
  }
  get connected() {
    return this.passage ? this.passage.via.link.active : this.nodes.some((n) => n.ready)
  }
  get enabled() {
    return !this.stopped && nowSeconds() < this.until && this.h.mode !== 'closed' && !this.h.shop.watching
  }
  private tick() {
    const now = nowSeconds()
    if (!this.enabled) return this.hooks.expired()
    for (const [id, t] of this.seen) if (t <= now) this.seen.delete(id)
    for (const [key, v] of this.latest) if (v.until <= now) this.latest.delete(key)
    for (const [pub, peer] of this.peers) if (peer.until <= now) this.drop(pub)
    if (this.connected && now >= this.heartbeat) this.broadcast()
  }
  private publish(e: Event) {
    if (this.passage) return carry(this.passage, this.h.me, e)
    let ok = false
    for (const n of this.nodes) if (n.publish(e)) ok = true
    return ok
  }
  private broadcast(justOpened?: LiveNode) {
    // A second subscription must not cause another burst on an already ready node.
    if (!justOpened || !this.heartbeat) this.heartbeat = nowSeconds() + 28
    for (const route of this.routes.values()) {
      if (justOpened) justOpened.publish(seek(this.keys, route, nowSeconds()))
      else if (route.fastReturn && !this.compact.has(route.topic))
        this.publish(seek(this.keys, route, nowSeconds()))
      else
        void this.here(
          route,
          false,
          this.compact.has(route.topic) && !this.legacy.has(route.topic) && route.scope !== 'local',
        )
    }
    // Earlier 0.7.4 builds only understand full announcements. If one was
    // already waiting when we arrived, our small query will go unanswered.
    if (justOpened && !this.fullTimer)
      this.fullTimer = window.setTimeout(() => {
        this.fullTimer = 0
        if (!this.enabled) return
        for (const r of this.routes.values()) {
          if ([...this.peers.values()].some((peer) => peer.topic === r.topic)) continue
          // A private return route binds both ends of an already negotiated
          // session. Retransmit just the query if one side lost its first one.
          if (r.fastReturn) this.publish(seek(this.keys, r, nowSeconds()))
          else if (!r.creator) void this.here(r)
        }
      }, 5500)
  }
  private async here(route: Route, reply = false, compact = false) {
    if (!this.enabled) return
    try {
      const e = await announce(
        this.h.me,
        this.keys,
        route,
        reply ? 'reply' : 'here',
        ++this.seq,
        nowSeconds(),
        compact,
      )
      if (this.enabled && this.publish(e)) this.announced.add(route.topic)
    } catch {
      if (this.enabled) this.hooks.expired()
    }
  }
  // Coalesce requests per topic. A query can elicit one normal, signed
  // broadcast. It is never surfaced as a peer or used to approve a call.
  private async respond(route: Route, reply: boolean, compact: boolean) {
    const k = route.topic + (compact ? '/packed' : '/full')
    const now = performance.now()
    if ((this.replies.get(k) ?? -Infinity) + 400 > now) return
    this.replies.set(k, now)
    await this.here(route, reply, compact)
  }
  private drop(pub: string) {
    if (!this.peers.delete(pub)) return
    this.hooks.offline(pub)
    this.hooks.change()
  }
  private enqueue(raw: unknown) {
    if (!this.enabled || this.queued >= 64) return
    this.queued++
    this.chain = this.chain
      .then(() => this.read(raw))
      .catch(() => {
        // Untrusted relays may send invalid signatures or ciphertext. Ignore just that event.
      })
      .finally(() => {
        this.queued--
      })
  }
  private async read(raw: unknown) {
    if (!this.enabled) return
    const now = nowSeconds()
    const id = (raw as { id?: string } | null)?.id
    if (typeof id !== 'string' || this.seen.has(id) || this.seen.size >= 2048) return
    const e = checkEvent(raw, now, this.pub, this.topics, (key) => this.peers.has(key))
    if (!e) return
    this.seen.set(e.id, now + callSeconds + 30)
    if (e.tags[0][0] === 'p') {
      const peer = this.peers.get(e.pubkey)
      if (!peer || peer.until <= now) return
      const msg = openPacket(e, this.keys, peer, now)
      if (msg) await this.hooks.receive(peer, msg)
      return
    }
    const route = this.routes.get(e.tags[0][1])!
    if (e.content.startsWith('?')) {
      if (!this.passage && !this.peers.has(e.pubkey) && isSeek(e, route))
        await this.respond(route, false, true)
      return
    }
    const peer = await readBeacon(e, route, this.peers.get(e.pubkey))
    if (!peer || !this.enabled || !this.h.compatible(peer)) return
    if (
      this.passage &&
      ((this.passage.initial && peer.pub !== this.passage.initial.pubkey) ||
        (this.peers.size && !this.peers.has(peer.pub)))
    )
      return
    const last = this.latest.get(peer.pub)
    if (last ? last.seq >= peer.seq : this.latest.size >= 128) return
    const prev = this.peers.get(peer.pub)
    if (
      prev &&
      (peer.topic !== prev.topic ||
        peer.key !== prev.key ||
        peer.islandId !== prev.islandId ||
        (peer.op !== 'bye' && (peer.verifyKey !== prev.verifyKey || peer.exchange !== prev.exchange)))
    )
      return
    this.latest.set(peer.pub, { seq: peer.seq, until: now + liveSeconds + 30 })
    if (peer.op === 'bye') return this.drop(peer.pub)
    if (!prev && this.peers.size >= 32) return
    if (prev?.compact) peer.compact = true
    if (peer.compact) this.compact.add(route.topic)
    else this.legacy.add(route.topic)
    // Publish the signed reply before exposing an actionable peer. This
    // keeps the first request, including a fast redial, behind our proof.
    if (!prev && peer.op === 'here') await this.respond(route, true, peer.compact)
    if (!this.enabled) return
    this.peers.set(peer.pub, peer)
    if (!prev) this.hooks.change()
  }
  send(peer: Beacon, packet: Packet) {
    const now = nowSeconds()
    const verified = this.peers.get(peer.pub)
    if (
      !this.enabled ||
      !verified ||
      verified.until <= now ||
      verified.key !== peer.key ||
      verified.topic !== peer.topic ||
      packet.deadline <= now
    )
      return false
    return this.publish(
      deliver(this.keys, verified, packet, packet.op === 'request' ? packet.deadline - callSeconds : now),
    )
  }
  close() {
    if (this.stopped) return
    this.stopped = true
    this.turn = undefined
    clearInterval(this.timer)
    clearTimeout(this.fullTimer)
    this.replies.clear()
    this.peers.clear()
    const finish = () => {
      for (const n of this.nodes) n.close()
      this.keys.destroy()
      for (const r of this.routes.values()) r.secret?.fill(0)
    }
    if (!this.connected) return finish()
    // Best effort on page close. Heartbeat expiry also removes an abruptly closed tab.
    const deadline = window.setTimeout(finish, 500)
    void Promise.allSettled(
      [...this.routes.values()].map(async (r) => {
        if (!this.announced.has(r.topic)) return
        const packed = this.compact.has(r.topic) && !this.legacy.has(r.topic)
        this.publish(await announce(this.h.me, this.keys, r, 'bye', ++this.seq, nowSeconds(), packed))
      }),
    ).finally(() => {
      clearTimeout(deadline)
      finish()
    })
  }
}
