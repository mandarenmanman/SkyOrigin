import { signatureOK } from '../net/identity.ts'
import type { Harbor, Listener, Peer } from '../net/harbor.ts'
import { head, matches, nonce, sized, type Data, type Member } from '../net/protocol.ts'
import type { Island } from '../state.ts'
import {
  adjust,
  blank,
  checkDeal,
  decide,
  difference,
  issue,
  lane,
  orderKey,
  parties,
  permittedHop,
  proof,
  role,
  seal,
  stage,
  terms,
  validBook,
  yard,
  yards,
  type Deal,
  type Entry,
  type Freight,
  type Lane,
} from './model.ts'

export class Exchange {
  private h: Harbor
  private s: Island
  private save: () => boolean
  private update: Listener
  private queue = Promise.resolve()
  private valid = true
  constructor(h: Harbor, s: Island, save: () => boolean, update: Listener) {
    this.h = h
    this.s = s
    this.save = save
    this.update = update
  }
  get book() {
    return this.s.freight ?? blank()
  }
  get unread() {
    return this.book.orders.filter((r) => r.unread).length
  }
  get capacity() {
    return yard(this.s)
  }
  get busy() {
    return !!this.s.duty?.pending || this.h.shop.watching
  }
  get error() {
    return !this.valid
  }
  async audit() {
    const book = this.book
    const seen = new Set<string>()
    try {
      if (!validBook(book)) throw Error()
      for (const e of book.orders) {
        const d = e.deal,
          b = d.bill,
          pos = role(b, this.h.me.key)
        if (
          !(await checkDeal(d)) ||
          seen.has(orderKey(d)) ||
          !parties(b).some((m) => m.key === this.h.me.key && m.islandId === this.h.me.islandId) ||
          (pos === 'vendor' && stage(d) === 1) ||
          (pos !== 'keeper' && e.carrying)
        )
          throw Error()
        seen.add(orderKey(d))
      }
    } catch {
      this.valid = false
    }
  }
  serialize<T>(work: () => Promise<T>) {
    const result = this.queue.then(work)
    this.queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  // Inventory, the irreversible decision and its outbox share ONE localStorage
  // write. No send before commit, and no asynchronous gap after stock checks.
  private commit(next: Freight, delta: Parameters<typeof adjust>[1] = {}) {
    if (!this.valid || this.busy) throw Error('暂不能变更货单，请先核对账本和离岛安排。')
    const s = this.s,
      old = s.freight,
      stock = s.stock
    const changed = adjust(stock, delta)
    if (!validBook(next)) throw Error('航线或账本已满，请勿继续发货。')
    s.stock = changed
    s.freight = next
    let ok = false
    try {
      ok = this.save()
    } finally {
      if (!ok) {
        s.stock = stock
        if (old) s.freight = old
        else delete s.freight
      }
    }
    if (!ok) throw Error('写入失败，仓库与货单已回滚。')
  }
  private replace(old: Entry | undefined, next: Entry, delta?: Parameters<typeof adjust>[1]) {
    const book = this.book
    if (old && !book.orders.includes(old)) throw Error('货单已更新，请重新核对。')
    this.commit(
      { ...book, orders: old ? book.orders.map((o) => (o === old ? next : o)) : [next, ...book.orders] },
      delta,
    )
  }
  private known(m: Member) {
    return this.h.chart.members.get(m.islandId)?.key === m.key && !this.h.logbook.blocked.has(m.key)
  }
  private checkLane(l: Lane) {
    if (
      !terms(l, this.capacity.capacity) ||
      [l.buyer, l.keeper].some((m) => m && (m.key === this.h.me.key || !this.known(m)))
    )
      throw Error('请核对往返载量和航线上的岛主身份。')
  }
  build(level: number) {
    const b = this.book,
      y = yards[level]
    if (level !== b.level + 1 || !y) throw Error('云港已经更新。')
    this.commit({ ...b, level }, { wood: -y.wood, wheat: -y.wheat })
  }
  add(l: Lane) {
    this.checkLane(l)
    const b = this.book
    if (b.lines.length >= this.capacity.lines) throw Error('常用航线已满，可收起旧航线或扩建云港。')
    if (b.lines.some((r) => JSON.stringify(lane(r)) === JSON.stringify(lane(l))))
      throw Error('已保存这条航线。')
    const line = { ...lane(l), id: nonce() }
    this.commit({ ...b, lines: [line, ...b.lines] })
    return line.id
  }
  remove(id: string) {
    this.commit({ ...this.book, lines: this.book.lines.filter((l) => l.id !== id) })
  }
  private pending(key: string) {
    return this.book.orders.filter(
      ({ deal: d }) => stage(d) !== 2 && parties(d.bill).some((m) => m.key === key),
    ).length
  }
  async dispatch(id: string) {
    const l = this.book.lines.find((l) => l.id === id)
    if (!l) throw Error('航线已变更。')
    this.checkLane(l)
    const h = this.h,
      target = h.byKey(l.buyer.key),
      carrier = l.keeper && h.byKey(l.keeper.key)
    if (![target, carrier].some((p) => p?.link.active && p.link.features.includes('freight/1')))
      throw Error('请先连接买家或本单代管人，并确认双方都已启用货运。')
    if (this.pending(l.buyer.key) >= 4 || this.pending(h.me.key) >= 32)
      throw Error('尚有多张未结货单，请先完成之前的交付。')
    const deal = await issue(h.me, l)
    this.checkLane(l)
    const e = { deal, carrying: false, sent: [], unread: false }
    this.replace(undefined, e, difference(deal, 'vendor', true))
    this.flush(e)
    return deal.bill.signature
  }
  entry(sig: string) {
    return this.book.orders.find((e) => e.deal.bill.signature === sig)
  }
  private require(sig: string) {
    const e = this.entry(sig)
    if (!e) throw Error('没有这张货单。')
    return e
  }
  read(sig: string) {
    const e = this.entry(sig)
    if (e?.unread && !this.busy && !this.error) this.replace(e, { ...e, unread: false })
  }
  acceptCarry(sig: string) {
    const e = this.require(sig)
    if (e.deal.bill.keeper?.key !== this.h.me.key || !parties(e.deal.bill).every((m) => this.known(m)))
      throw Error('货单的委托人或收货人不符。')
    const next = { ...e, carrying: true, unread: false }
    this.replace(e, next)
    this.flush(next)
  }
  async buy(sig: string, taken: number) {
    const e = this.require(sig)
    if (!this.known(e.deal.bill.vendor)) throw Error('请先核对发货人身份。')
    const deal = await decide(this.h.me, e.deal, taken)
    if (!this.known(deal.bill.vendor)) throw Error('发货人已不可用。')
    const next = { ...e, deal, unread: false, sent: [] }
    this.replace(e, next, difference(deal, 'buyer'))
    this.flush(next)
  }
  resend(sig: string) {
    this.flush(this.require(sig), undefined, true)
  }
  connected(p: Peer) {
    if (!this.valid || this.busy || !p.link.features.includes('freight/1')) return
    for (const e of this.book.orders) this.flush(e, p)
  }
  private flush(e: Entry, only?: Peer, force = false) {
    const h = this.h,
      d = e.deal,
      b = d.bill,
      me = h.me.key
    if (this.busy || this.error || h.mode === 'closed' || (role(b, me) === 'keeper' && !e.carrying)) return
    if (!this.known(b.vendor) || !this.known(b.buyer)) return
    for (const target of parties(b)) {
      if (
        !this.known(target) ||
        !permittedHop(b, stage(d), me, target.key) ||
        (!force && e.sent.includes(target.key))
      )
        continue
      const p = h.byKey(target.key)
      if (!p || (only && p !== only) || !p.link.active || !p.link.features.includes('freight/1')) continue
      p.link.send({ ...head('freight/1'), op: 'deliver', deal: d })
    }
  }
  async receive(p: Peer, m: Data) {
    if (!this.valid || this.busy || !p.link.active) return
    const h = this.h,
      from = p.other.key,
      me = h.me.key
    if (!this.known(p.other)) return
    if (m.op === 'stored' && matches(m, 'freight/1', 'op proof') && signatureOK(m.proof)) {
      const old = this.book.orders.find((e) => proof(e.deal) === m.proof)
      if (old && !old.sent.includes(from) && permittedHop(old.deal.bill, stage(old.deal), me, from)) {
        this.replace(old, { ...old, sent: [...old.sent, from] })
        this.update()
      }
      return
    }
    if (
      m.op !== 'deliver' ||
      !matches(m, 'freight/1', 'op deal') ||
      !h.flood.allow(from, 'order') ||
      !(await checkDeal(m.deal))
    )
      return
    const d = m.deal as Deal,
      b = d.bill,
      step = stage(d),
      pos = role(b, me)
    if (
      !p.link.active ||
      !this.known(p.other) ||
      !this.known(b.vendor) ||
      !this.known(b.buyer) ||
      !permittedHop(b, step, from, me) ||
      (b.keeper && (pos === 'keeper' || from === b.keeper.key) && !this.known(b.keeper))
    )
      return
    const prev = this.book.orders.find((e) => orderKey(e.deal) === orderKey(d))
    const ack = () => p.link.send({ ...head('freight/1'), op: 'stored', proof: proof(d) })
    if (prev) {
      if (
        prev.deal.bill.signature !== b.signature ||
        (d.decision && prev.deal.decision && d.decision !== prev.deal.decision)
      )
        return
      if (stage(prev.deal) >= step) {
        ack()
        return
      }
      if (pos === 'buyer' && (!prev.deal.decision || prev.deal.decision !== d.decision)) return
    } else if (
      step !== 0 ||
      this.pending(b.vendor.key) >= 4 ||
      this.pending(me) >= 32 ||
      this.book.orders.length >= 512
    )
      return
    const next: Entry = { deal: d, sent: [], unread: true, carrying: prev?.carrying ?? false }
    if (pos === 'vendor') {
      if (!prev || step !== 1) return
      next.deal = await seal(h.me, d)
      if (!p.link.active || !this.known(b.buyer)) return
      this.replace(prev, next, difference(d, 'vendor'))
    } else this.replace(prev, next)
    ack()
    this.flush(next)
    this.update(
      pos === 'vendor'
        ? '回船已到，货款与余货已入库。'
        : pos === 'keeper'
          ? '收到指定给你的代管货单。'
          : step === 2
            ? '商家确认收讫，交易已结清。'
            : '商船已到，签收前请核对货物与价格。',
    )
  }
}
