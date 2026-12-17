import type { Harbor } from '../net/harbor'
import type { Identity } from '../net/protocol'
import { record, identity } from '../net/vault'
import type { Island } from '../state'
import type { Pane } from '../panels'
import { append, arrange, decide, inspect, reconcile, slot, type Book, type Order } from './ledger'
import { home, history, letter, preview, readPlan, review, sleeping } from './panes'
import type { Schedule } from './shift'

export class Steward {
  private island: Island
  private harbor: Harbor
  private save: () => boolean
  private plan?: Schedule
  private preview?: Order
  private actor?: Identity
  busy = false
  constructor(island: Island, harbor: Harbor, save: () => boolean) {
    this.island = island
    this.harbor = harbor
    this.save = save
  }
  get pending() {
    return this.island.duty?.pending
  }
  private async me() {
    this.actor ??= this.harbor.certified?.me ?? (await identity(this.island.id))
    return this.actor
  }
  private async load() {
    return (await record<Book>(slot(this.island.id))) ?? []
  }
  private commit(next: Island) {
    const s = this.island,
      old = { ...s }
    Object.assign(s, next)
    if (!this.save()) {
      Object.assign(s, old)
      throw new Error('暂时不能写入家园。签名回执已保存，请恢复存储后重新打开。')
    }
  }
  async resume() {
    const s = this.island
    if (!s.duty) {
      // An older single-island save may predate the signed ledger. Never replay
      // a newer ledger on top of it without the matching pending order.
      const previous = await this.load().catch(() => undefined)
      if (previous?.length) throw new Error('家园存档缺少已确认的值守进度。')
      return
    }
    const me = await this.me()
    const book = await this.load()
    const updated = await reconcile(s, me, book)
    if (updated !== s) {
      this.commit(updated)
      return letter(book.at(-1)!)
    }
    if (this.pending) return review(this.pending, (await inspect(s, me, this.pending)).flow)
  }
  async act(id: string): Promise<Pane> {
    if (this.busy) throw new Error('正在核对值守记录。')
    this.busy = true
    try {
      return await this.perform(id)
    } finally {
      this.busy = false
    }
  }
  private async perform(id: string): Promise<Pane> {
    const [, op, arg] = id.split(':')
    const s = this.island,
      h = this.harbor
    if (!this.save()) throw new Error('请先允许本机存档。')
    const me = await this.me()
    const book = await this.load()
    const updated = await reconcile(s, me, book)
    if (updated !== s) {
      this.commit(updated)
      return letter(book.at(-1)!)
    }
    if (this.pending) {
      if (op === 'settle' || op === 'cancel') {
        const receipt = await decide(s, me, op)
        if (!this.save()) throw new Error('家园已更新，请重新打开。')
        const saved = await record<Book>(slot(s.id), (old) => append(old, receipt))
        this.commit(await reconcile(s, me, saved!))
        this.preview = undefined
        this.plan = undefined
        return letter(receipt)
      }
      return review(this.pending, (await inspect(s, me, this.pending)).flow)
    }
    if (op === 'history') return history(book)
    if (op === 'read') {
      const r = book.find((r) => r.order.seq === Number(arg))
      if (!r) throw new Error('这封信不在最近的记录中。')
      return letter(r)
    }
    if (op === 'preview') {
      const plan = readPlan()
      this.preview = await arrange(s, me, plan)
      this.plan = plan
      const { flow } = await inspect(s, me, this.preview)
      return preview(flow, plan, !!(h.peers.size || h.pending || h.relay?.enabled))
    }
    if (op === 'leave') {
      if (!this.preview) throw new Error('请先核对出发清单。')
      const order = this.preview
      await inspect(s, me, order)
      const old = s.duty
      s.duty = { seq: order.seq - 1, head: order.previous, pending: order }
      if (!this.save()) {
        s.duty = old
        throw new Error('存档失败，值守未开始。')
      }
      h.shutdown(false)
      return sleeping(order)
    }
    return home(s, this.plan)
  }
}
