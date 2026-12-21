import { generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import type { TurnAccess } from '../net/turn.ts'
import type { Harbor } from '../net/harbor.ts'
import { nowSeconds } from '../relay/entry.ts'
import { LiveNode } from './transport.ts'
import {
  announce,
  checkEvent,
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
  readonly secret = generateSecretKey()
  readonly pub = getPublicKey(this.secret)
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
  private answers = new Map<string, number>()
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
  ) {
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
  open() {
    for (const n of this.nodes) n.open(this.pub, [...this.topics])
    this.timer = window.setInterval(() => this.tick(), 2000)
  }
  get connected() {
    return this.nodes.some((n) => n.ready)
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
    let ok = false
    for (const n of this.nodes) if (n.publish(e)) ok = true
    return ok
  }
  private broadcast(justOpened?: LiveNode) {
    // A second subscription must not cause another burst on an already ready node.
    if (!justOpened || !this.heartbeat) this.heartbeat = nowSeconds() + 28
    for (const route of this.routes.values()) this.here(route, justOpened)
  }
  private here(route: Route, justOpened?: LiveNode) {
    if (!this.enabled) return
    void announce(this.h.me, this.secret, route, 'here', ++this.seq, nowSeconds())
      .then((e) => {
        if (!this.enabled) return
        if (justOpened) justOpened.publish(e)
        else this.publish(e)
      })
      .catch(() => {
        if (this.enabled) this.hooks.expired()
      })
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
      const msg = openPacket(e, this.secret, peer, now)
      if (msg) await this.hooks.receive(peer, msg)
      return
    }
    const route = this.routes.get(e.tags[0][1])!
    const peer = await readBeacon(e, route)
    if (!peer || !this.enabled || !this.h.compatible(peer)) return
    const last = this.latest.get(peer.pub)
    if (last ? last.seq >= peer.seq : this.latest.size >= 128) return
    const prev = this.peers.get(peer.pub)
    if (prev && (peer.topic !== prev.topic || peer.key !== prev.key || peer.islandId !== prev.islandId))
      return
    this.latest.set(peer.pub, { seq: peer.seq, until: now + liveSeconds + 30 })
    if (peer.op === 'bye') return this.drop(peer.pub)
    if (!prev && this.peers.size >= 32) return
    this.peers.set(peer.pub, peer)
    if (prev) return
    // A late subscriber missed our last heartbeat. Answer once, coalescing arrivals.
    if (!this.answers.has(route.topic))
      this.answers.set(
        route.topic,
        window.setTimeout(() => {
          this.answers.delete(route.topic)
          this.here(route)
        }, 180),
      )
    this.hooks.change()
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
      deliver(
        this.secret,
        peer.pub,
        peer.topic,
        packet,
        packet.op === 'request' ? packet.deadline - callSeconds : now,
      ),
    )
  }
  close() {
    if (this.stopped) return
    this.stopped = true
    this.turn = undefined
    clearInterval(this.timer)
    for (const t of this.answers.values()) clearTimeout(t)
    this.peers.clear()
    const finish = () => {
      for (const n of this.nodes) n.close()
      this.secret.fill(0)
      for (const r of this.routes.values()) r.secret?.fill(0)
    }
    if (!this.connected) return finish()
    // Best effort on page close. Heartbeat expiry also removes an abruptly closed tab.
    const deadline = window.setTimeout(finish, 500)
    void Promise.allSettled(
      [...this.routes.values()].map(async (r) => {
        this.publish(await announce(this.h.me, this.secret, r, 'bye', ++this.seq, nowSeconds()))
      }),
    ).finally(() => {
      clearTimeout(deadline)
      finish()
    })
  }
}
