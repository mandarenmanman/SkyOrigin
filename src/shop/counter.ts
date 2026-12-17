import type { Harbor, Listener, Peer } from '../net/harbor.ts'
import {
  createIdentity,
  exact,
  head,
  matches,
  sized,
  worldId,
  type Data,
  type Identity,
} from '../net/protocol.ts'
import { blocks, BlockReader } from '../net/blocks.ts'
import { basketLimit, batchText, canCollect, checkBasket, idsFor, manifest, related } from './basket.ts'
import { record } from '../net/vault.ts'
import {
  extend,
  Inbox,
  incomingEntry,
  issue,
  numberOf,
  packets,
  type Chain,
  type Op,
  type RecordEntry,
} from '../jade/proof.ts'
import { promised } from '../duty/shift.ts'
import type { Island } from '../state.ts'
import {
  audit,
  checkChain,
  checkLicense,
  checkRow,
  description,
  requireShop,
  seal,
  setup,
  tally,
  type License,
  type Stamp,
  type Stall,
} from './model.ts'

export class Counter {
  private h: Harbor
  private home: Island
  private save: () => boolean
  private update: Listener
  private baker?: Identity
  private queue = Promise.resolve()
  private inboxes = new WeakMap<Peer, { box: Inbox; license: License }>()
  private baskets = new WeakMap<Peer, BlockReader>()
  private writes = new WeakMap<Peer, Promise<void>>()
  private get key() {
    return 'baker:' + worldId + ':' + this.h.me.key + ':' + this.home.id
  }
  stamps = new Map<string, Stamp>()
  watching = false
  away = new Set<string>()
  problem = ''
  incomplete = false
  constructor(h: Harbor, s: Island, save: () => boolean, update: Listener) {
    this.h = h
    this.home = s
    this.save = save
    this.update = update
  }
  get stall() {
    return this.baker ? this.home.stall : undefined
  }
  get supply() {
    return Math.max(0, this.home.stock.bread - promised(this.home, this.h.me.key))
  }
  get clients() {
    return [...this.h.peers.values()].filter((p) => p.link.active && p.link.features.includes('shop/1'))
  }
  private async valid(l: License) {
    const member = this.h.chart.members.get(l?.island)
    return (
      !!member &&
      (await checkLicense(l, member)) &&
      ![...this.h.chart.members.values()].some((m) => m.key === l.baker)
    )
  }
  async load() {
    const s = this.home
    if (s.stall)
      try {
        const key = await record<Identity>(this.key)
        requireShop(key?.key === s.stall.license.baker && key?.islandId === s.id)
        await audit(s.stall, this.h.me)
        this.baker = key
      } catch {
        this.problem = '店铺签名、存货或居民密钥无法核对，已暂停办理。'
      }
    for (const [id, x] of Object.entries(s.stamps ?? {})) {
      try {
        if (!(await this.valid(x.license))) continue
        await checkRow(id, x.entry, x.license)
        if (x.entry.chain.steps.some((m) => m.from === this.h.me.key || m.to === this.h.me.key))
          this.stamps.set(id, x)
      } catch {
        /* Quarantine a bad voucher without discarding other holders' records. */
      }
    }
    for (const [id, x] of this.stamps) {
      try {
        this.basket(x)
      } catch {
        this.stamps.delete(id)
        this.incomplete = true
      }
    }
  }
  basket(x: Stamp) {
    return related(x.entry.chain, (id) => {
      const member = this.stamps.get(id)
      return member?.license.accepted === x.license.accepted ? member.entry : undefined
    })
  }
  serialize(fn: () => Promise<void>) {
    const task = this.queue.then(fn)
    this.queue = task.catch(() => {})
    return task
  }
  private write(stall: Stall, delta = 0) {
    const s = this.home
    requireShop(
      !s.duty?.pending &&
        Number.isSafeInteger(s.stock.bread + delta) &&
        s.stock.bread + delta >= 0 &&
        (delta >= 0 || -delta <= this.supply),
      '请先为岛主自己的承诺留足面包。',
    )
    const old = s.stall
    s.stall = stall
    s.stock.bread += delta
    if (!this.save()) {
      s.stall = old
      s.stock.bread -= delta
      throw new Error('柜台未能保存，本次变动未生效。')
    }
  }
  private receiveStamps(license: License, rows: RecordEntry[], credit: number) {
    const s = this.home
    requireShop(!s.duty?.pending && Number.isSafeInteger(s.stock.bread + credit))
    const old = s.stamps
    const entries = rows.map((entry) => [numberOf(entry.chain), { license, entry }] as const)
    s.stamps = { ...old, ...Object.fromEntries(entries) }
    s.stock.bread += credit
    if (!this.save()) {
      s.stamps = old
      s.stock.bread -= credit
      throw new Error('行囊不能保存，稍后再试。')
    }
    for (const [id, stamp] of entries) this.stamps.set(id, stamp)
  }
  async create() {
    requireShop(!this.home.stall && !this.problem)
    const generated = await createIdentity(this.home.id)
    const baker = await record<Identity>(this.key, (old) => old ?? generated)
    const stall = await setup(this.h.me, baker!)
    this.write(stall)
    this.baker = baker
  }
  private async amend(patch: Partial<Stall>, delta = 0) {
    const st = this.stall
    requireShop(st && this.baker)
    const result = await seal({ ...st, ...patch }, this.baker)
    requireShop(st === this.stall)
    this.write(result, delta)
  }
  async move(op: 'deposit' | 'withdraw' | 'keep', n: number) {
    const st = this.stall
    requireShop(st && Number.isSafeInteger(n) && n >= 0 && n <= 999, '请填 0 到 999 的整数。')
    if (op === 'keep') return this.amend({ keep: n })
    requireShop(n > 0, '请填写需要移交的数量。')
    if (op === 'withdraw') {
      requireShop(n <= tally(st).free, '已预留或留给居民的面包不能收回。')
      return this.amend({ stock: st.stock - n, returned: st.returned + n }, n)
    }
    requireShop(op === 'deposit' && n <= this.supply, '仓库可拨给店里的面包不够。')
    await this.amend({ stock: st.stock + n, received: st.received + n }, -n)
  }
  async open(yes: boolean) {
    await this.amend({ open: yes })
    if (yes) await this.fulfil()
  }
  private send(license: License, chain: Chain, only?: Peer) {
    const last = chain.steps.at(-1)!
    const target = last.to === license.baker ? license.owner : last.to
    const p = only ?? this.clients.find((p) => p.other.key === target)
    if (!p || target !== p.other.key || !p.link.active || !p.link.features.includes('shop/1')) return
    if (idsFor(chain)[0] !== numberOf(chain)) return
    const sending = (this.writes.get(p) ?? Promise.resolve()).then(async () => {
      const shop = license.baker === this.baker?.key
      if (!shop && this.watching) return
      const lookup = (id: string) => (shop ? this.stall?.orders[id] : this.stamps.get(id)?.entry)
      if (lookup(numberOf(chain))?.chain !== chain) return
      const group = related(chain, lookup)
      if (group.some((r) => r.conflict)) return
      if (group.length > 1) {
        const batch = { license, chains: group.map((r) => r.chain) }
        for (const part of blocks(batch, '合领清单过长。')) {
          if (!(await p.link.drain()) || !p.link.send({ ...head('shop/1'), op: 'basket', ...part })) return
        }
      } else {
        for (const part of packets(chain)) {
          if (!(await p.link.drain()) || !p.link.send({ ...head('shop/1'), op: 'step', license, part }))
            return
        }
      }
    })
    this.writes.set(
      p,
      sending.catch(() => this.update('麦穗印待重传。')),
    )
  }
  private async store(rows: RecordEntry[]) {
    const stall = this.stall
    requireShop(stall && rows.length > 0)
    const orders = { ...stall.orders }
    const delivered = (c?: Chain) => c?.steps.find((s) => s.op === 'deliver')?.amount ?? 0
    let debit = 0
    for (const row of rows) {
      const id = numberOf(row.chain)
      packets(row.chain)
      const change = delivered(row.chain) - delivered(orders[id]?.chain)
      requireShop(change >= 0)
      debit += change
      orders[id] = row
    }
    for (const row of rows) related(row.chain, (id) => orders[id])
    await this.amend({ stock: stall.stock - debit, orders })
    for (const row of rows)
      if (!row.conflict && row.chain.steps.at(-1)?.from === this.baker!.key)
        this.send(stall.license, row.chain)
  }
  checkGrant(to: string, n: number, count: number) {
    const st = this.stall
    requireShop(st?.open && this.baker && !this.watching, '请先让桂婶开店。')
    requireShop(
      this.clients.some((p) => p.other.key === to && !this.away.has(to)),
      '请先与领印人直连。',
    )
    requireShop(Number.isInteger(count) && count >= 1 && count <= basketLimit, '每次可以签发 1 至 8 张。')
    requireShop(
      positiveAmount(n) && n * count <= tally(st).free,
      '可分配数量不足，或超出每印 1 至 99 个的范围。',
    )
    return st
  }
  async grant(to: string, n: number, count = 1) {
    const st = this.checkGrant(to, n, count)
    const rows = await Promise.all(
      Array.from({ length: count }, async () => ({
        chain: await issue(this.baker!, to, description(n), n),
      })),
    )
    const ids = rows.map((r) => numberOf(r.chain))
    requireShop(new Set(ids).size === count && ids.every((id) => !st.orders[id]))
    await this.store(rows)
  }
  selection(ids: string[]) {
    const stamps = ids.map((id) => {
      const x = this.stamps.get(id)
      requireShop(x && canCollect(x.entry, this.h.me.key), '请重新核对可以领取的麦穗印。')
      return x
    })
    const text = manifest(stamps.map((x) => x.entry.chain))
    const license = stamps[0].license
    requireShop(
      stamps.every((x) => x.license.accepted === license.accepted),
      '一次只能向同一座面包铺领取。',
    )
    return { stamps, license, text }
  }
  async collect(ids: string[]) {
    const { stamps, license, text } = this.selection(ids)
    await this.signStamps(
      license,
      stamps.map((x) => x.entry),
      'ask',
      text,
    )
  }
  private async signStamps(license: License, group: RecordEntry[], op: Op, text: string, to = '') {
    requireShop(group.every((row) => !row.conflict) && !this.watching)
    const rows = await Promise.all(
      group.map(async (row) => {
        const chain = await extend(row.chain, this.h.me, op, text, to)
        packets(chain)
        return { chain }
      }),
    )
    checkBasket(rows.map((r) => r.chain))
    this.receiveStamps(license, rows, 0)
    for (const row of rows) this.send(license, row.chain)
  }
  async act(id: string, op: Op, text = '', to = '') {
    const x = this.stamps.get(id)
    requireShop(
      x && !x.entry.conflict && ['accept', 'refuse', 'ask', 'pass', 'receipt', 'dispute'].includes(op),
    )
    if (op === 'pass')
      requireShop(
        to !== x.license.owner && this.clients.some((p) => p.other.key === to && !this.away.has(to)),
        '请先和受让人直连。',
      )
    await this.signStamps(x.license, this.basket(x), op, text, to)
  }
  async explain(id: string, tip: string, text: string) {
    const st = this.stall
    const row = st?.orders[id]
    requireShop(
      st && this.baker && row && !this.watching && row.chain.steps.at(-1)?.signature === tip,
      '流水已有变化，请重新核对。',
    )
    requireShop(text.trim().length > 0 && text.length <= 240, '请填写 1 至 240 字的核对说明。')
    const group = related(row.chain, (key) => st.orders[key])
    requireShop(group.every((r) => !r.conflict))
    await this.store(
      await Promise.all(
        group.map(async (r) => ({
          chain: await extend(r.chain, this.baker!, 'correct', text),
        })),
      ),
    )
  }
  resend(id: string) {
    const x = this.stamps.get(id)
    if (x && !x.entry.conflict && x.entry.chain.steps.at(-1)?.from === this.h.me.key)
      this.send(x.license, this.basket(x)[0].chain)
  }
  private async fulfil(only?: string) {
    const st = this.stall
    if (!st?.open || !this.baker) return
    for (const [id, row] of Object.entries(st.orders)) {
      if ((only && only !== id) || row.conflict || row.chain.steps.at(-1)?.op !== 'request') continue
      const target = row.chain.steps.at(-1)!.from
      if (!this.clients.some((p) => p.other.key === target && !this.away.has(target))) continue
      const group = related(row.chain, (key) => st.orders[key])
      if (numberOf(group[0].chain) !== id || group.some((r) => r.conflict)) continue
      const delivered = await Promise.all(
        group.map(async (r) => {
          const accepted = await extend(r.chain, this.baker!, 'start')
          const text = batchText(accepted) || '桂婶核过麦穗印，面包已经装篮。'
          return { chain: await extend(accepted, this.baker!, 'deliver', text) }
        }),
      )
      await this.store(delivered)
    }
  }
  async connected(p: Peer) {
    if (!p.link.features.includes('shop/1')) return
    if (!this.watching)
      for (const stamp of this.stamps.values()) {
        const { entry, license } = stamp
        if (!entry.conflict && entry.chain.steps.at(-1)?.from === this.h.me.key)
          this.send(license, entry.chain, p)
      }
    if (!this.stall) return
    for (const row of Object.values(this.stall.orders)) {
      if (!row.conflict && row.chain.steps.at(-1)?.from === this.baker?.key)
        this.send(this.stall.license, row.chain, p)
    }
    await this.fulfil()
  }
  presence(away: boolean) {
    this.watching = away
    for (const p of this.clients) p.link.send({ ...head('shop/1'), op: away ? 'away' : 'back' })
  }
  async handle(p: Peer, m: Data) {
    if (matches(m, 'shop/1', 'op') && (m.op === 'away' || m.op === 'back')) {
      if (m.op === 'away') this.away.add(p.other.key)
      else if (this.away.delete(p.other.key)) {
        if (!this.watching) this.h.jade.connected(p)
        await this.connected(p)
      }
      this.update(
        this.h.name(p.other.islandId) + (m.op === 'away' ? ' 暂离，桂婶正在看店。' : ' 已回到岛上。'),
      )
      return
    }
    if (matches(m, 'shop/1', 'op size offset data') && m.op === 'basket') {
      if (m.offset === 0) this.baskets.set(p, new BlockReader())
      const batch = this.baskets.get(p)?.receive(m)
      if (!batch) return
      this.baskets.delete(p)
      requireShop(
        exact(batch, 'license chains') &&
          Array.isArray(batch.chains) &&
          batch.chains.length >= 2 &&
          batch.chains.length <= basketLimit,
      )
      return this.process(p, batch.license as License, batch.chains)
    }
    if (!matches(m, 'shop/1', 'op license part') || m.op !== 'step' || !m.part || typeof m.part !== 'object')
      return
    const part = m.part as Data,
      l = m.license as License
    if (part.issuer !== l?.baker || !sized(l?.baker, 32)) return
    if (part.index === 0) this.inboxes.set(p, { box: new Inbox(), license: l })
    const inbox = this.inboxes.get(p)
    if (!inbox || l.accepted !== inbox.license.accepted) return
    const c = inbox.box.add(part)
    if (!c) return
    this.inboxes.delete(p)
    await this.process(p, l, [c])
  }
  private async process(p: Peer, l: License, chains: Chain[]) {
    if (!(await this.valid(l))) {
      this.update('印章来源尚未核对。请先登记面包铺岛主，再让朋友重传。')
      return
    }
    for (const c of chains) await checkChain(c, l)
    checkBasket(chains)
    const last = chains[0].steps.at(-1)!
    const st = this.stall
    if (!p.link.active || this.home.duty?.pending) return
    const seller = l.baker === this.baker?.key && st && this.baker
    if (seller) {
      if (st!.license.accepted !== l.accepted || last.from !== p.other.key || last.to !== l.baker) return
    } else if (
      this.watching ||
      l.owner === this.h.me.key ||
      last.to !== this.h.me.key ||
      (last.from === l.baker ? p.other.key !== l.owner : last.from !== p.other.key)
    )
      return
    const old: (RecordEntry | undefined)[] = []
    for (const c of chains) {
      const id = numberOf(c)
      if (seller) {
        if (!st!.orders[id]) return
        old.push(st!.orders[id])
      } else {
        const stamp = this.stamps.get(id)
        if (!stamp && (this.home.stamps?.[id] || !['issue', 'pass'].includes(last.op))) return
        if (stamp && stamp.license.accepted !== l.accepted) return
        old.push(stamp?.entry)
      }
    }
    const results = await Promise.all(
      chains.map((c, i) => incomingEntry(old[i], c, seller || this.h.me, last.from)),
    )
    if (!p.link.active || this.home.duty?.pending || (!seller && this.watching)) return
    // Keep evidence of a divergent branch, but never advance or credit the
    // other rows when even one line conflicts or has already been processed.
    const conflicts = results.filter((x, i) => x.entry.conflict && x.entry !== old[i]).map((x) => x.entry)
    if (conflicts.length) {
      if (seller) await this.store(conflicts)
      else this.receiveStamps(l, conflicts, 0)
      this.update('麦穗印存在冲突，已暂停交付。')
      return
    }
    if (results.some((x, i) => x.entry === old[i])) return
    const rows = results.map((x) => x.entry)
    checkBasket(rows.map((r) => r.chain))
    if (seller) {
      await this.store(rows)
      await this.fulfil(idsFor(chains[0])[0])
      this.update(last.op === 'dispute' ? '持有人报告差异，请查看铺子流水。' : '桂婶更新了面包铺的账本。')
    } else {
      const credit = results.reduce((sum, r) => sum + r.credit, 0)
      if (last.op === 'deliver') requireShop(credit === rows.reduce((n, r) => n + r.chain.steps[0].amount, 0))
      this.receiveStamps(l, rows, credit)
      for (const row of rows) if (row.chain.steps.at(-1)?.from === this.h.me.key) this.send(l, row.chain)
      this.update(
        credit ? '已收到 ' + credit + ' 个面包，请核对并签收。' : '收到麦穗印消息，请到面包铺查看。',
      )
    }
  }
}
const positiveAmount = (n: number) => Number.isInteger(n) && n > 0 && n <= 99
