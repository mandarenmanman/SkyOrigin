import type { Harbor } from '../net/harbor.ts'
import { current } from '../net/copies.ts'
import type { Member } from '../net/protocol.ts'
import type { Sight } from './log.ts'

export type Point = { x: number; y: number }
export type Layer = 'all' | 'favorite' | 'trade' | 'visit'
export type Marker = Member &
  Point & {
    pin?: Sight
    name: string
    status: string
    state: 'home' | 'online' | 'open' | 'known' | 'copy' | 'unknown'
    friend: boolean
    trade: boolean
    invited: boolean
    slot: number
    via?: string
  }
// Breaks in the roster never move existing islands. Opposite slots are filled
// together so the first few destinations surround home even on a narrow screen.
export function position(slot: number): Point {
  if (!slot) return { x: 0, y: 0 }
  const ring = Math.ceil((Math.sqrt(1 + (4 * slot) / 3) - 1) / 2)
  const offset = slot - 1 - 3 * (ring - 1) * ring
  const angle = -Math.PI / 6 + (Math.floor(offset / 2) * Math.PI) / (3 * ring) + (offset % 2) * Math.PI
  return { x: Math.round(Math.cos(angle) * 256 * ring), y: Math.round(Math.sin(angle) * 175 * ring) }
}
export function findCopy(h: Harbor, key: string) {
  return [...h.copies.incoming.values()].find(
    (l) =>
      l.owner === key &&
      current(l) &&
      h.byKey(l.keeper)?.link.active &&
      !h.logbook.blocked.has(l.keeper) &&
      !h.logbook.blocked.has(l.owner),
  )
}
export function marker(h: Harbor, key: string): Marker | undefined {
  const home = h.me
  if (key === home.key)
    return {
      ...position(0),
      key,
      islandId: home.islandId,
      slot: 0,
      name: h.name(home.islandId),
      state: 'home',
      status: '我的家园',
      trade: false,
      friend: false,
      invited: false,
    }
  const pin = h.logbook.pins.get(key)
  if (!pin || h.logbook.blocked.has(key)) return
  const { islandId, slot } = pin
  const known = h.chart.members.get(islandId)?.key === key
  const peer = known ? h.peers.get(islandId) : undefined
  const active = peer?.link.active && !peer.link.trace.path.recovering
  const lease = known ? findCopy(h, key) : undefined
  const friend = h.logbook.isFriend(key)
  const conflict = h.chart.conflicts.has(islandId)
  const trade =
    h.trade.book.lines.some((l) => l.buyer.key === key) ||
    h.trade.book.orders.some((o) => o.deal.bill.vendor.key === key && o.deal.bill.buyer.key === h.me.key)
  const invited = h.inviter?.key === key || h.inviteSlots.some((m) => m.key === key)
  const state = !known
    ? 'unknown'
    : active && peer?.visiting === 'granted'
      ? 'open'
      : active
        ? 'online'
        : lease
          ? 'copy'
          : 'known'
  const status = !known
    ? '待核对'
    : conflict
      ? '名片冲突'
      : peer?.link.trace.path.recovering
        ? '等待恢复'
        : peer?.request
          ? '申请登岛'
          : state === 'open'
            ? '可访问'
            : peer?.visiting === 'waiting'
              ? '等待回应'
              : state === 'online'
                ? '可连接'
                : lease
                  ? lease.tourUntil
                    ? '代管可访问'
                    : '代管可读'
                  : '已发现'
  const name = !known
    ? '云中线索 ' + slot
    : !peer && !h.chart.cards.get(islandId) && lease && h.copies.reading.get(lease.signature)
      ? h.logbook.name(h.copies.reading.get(lease.signature)!.view.name)
      : h.name(islandId)
  return {
    ...position(slot),
    key,
    islandId,
    slot,
    pin,
    name,
    status,
    state,
    friend,
    trade,
    invited,
    via: pin.via,
  }
}
export function visible(m: Marker, layer: Layer) {
  return (
    m.state === 'home' ||
    layer === 'all' ||
    (layer === 'favorite' ? m.pin?.favorite : layer === 'visit' ? m.pin?.visits : m.trade)
  )
}
export function markers(h: Harbor, layer: Layer = 'all') {
  const result: Marker[] = [marker(h, h.me.key)!]
  for (const pin of h.logbook.pins.values()) {
    const point = marker(h, pin.key)
    if (point && visible(point, layer)) result.push(point)
  }
  return result
}
export function legend(m: Marker) {
  return [m.pin?.favorite ? '★' : null, m.friend ? '好友' : null, m.status, m.trade ? '商路' : null]
    .filter(Boolean)
    .join(' · ')
}
export function arc(a: Point, b: Point, t: number) {
  const bend = Math.min(85, Math.hypot(b.x - a.x, b.y - a.y) * 0.2)
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t - 4 * bend * t * (1 - t) }
}
export function zoomAt(center: Point, screen: Point, prev: number, scale: number): Point {
  return { x: center.x + screen.x * (1 / prev - 1 / scale), y: center.y + screen.y * (1 / prev - 1 / scale) }
}
