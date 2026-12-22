import type { AcceptPost } from './post.ts'
import { safeId } from '../ids.ts'
import {
  head,
  matches,
  nonce,
  positive,
  sized,
  textField,
  type Data,
  type Member,
  type Card,
} from '../net/protocol.ts'
import { readRecord, saveRecord } from '../net/vault.ts'
import type { Peer } from '../net/harbor.ts'
import { checkPublic, classify, label, type Policy } from './content.ts'

export type Arrival =
  'charted' | 'met' | 'card' | 'page' | 'copy' | 'invite' | 'entry' | 'registered' | 'commerce'
export type Sight = Member & {
  slot: number
  first: number
  source: Arrival
  via?: string
  recent?: string
  unseen: boolean
  favorite?: boolean
  last?: number
  visits?: number
  nickname?: string
  bio?: string
}
type Reference = Member & { article: string; via: string; at: number; ref: string }
type Visit = { key: string; at: number; kind: 'guest' | 'host' | 'copy' }
type Pledge = { rev: number; yes: boolean; ticket: string; answer: string }
type Contact = { local?: Pledge; remote?: Pledge }
type Snapshot = {
  pins: Sight[]
  visits: Visit[]
  contacts: [string, Contact][]
  blocked: string[]
  policy: Policy
  kept: string[]
  hidden: string[]
  nickname: string
  bio: string
  introduced?: boolean
  post?: AcceptPost
  references?: Reference[]
}
export function relation(c?: Contact) {
  const a = c?.local,
    b = c?.remote
  if (a?.yes && b?.yes && (a.answer === b.ticket || b.answer === a.ticket)) return 'friends'
  if (b?.yes && b.ticket !== a?.answer) return 'incoming'
  if (a?.yes && a.ticket !== b?.answer) return 'waiting'
  return 'none'
}
export class Logbook {
  private store = ''
  private next = 1
  private notices = new Set<string>()
  private saving = Promise.resolve()
  private warn: (msg: string) => void
  readonly pins = new Map<string, Sight>()
  contacts = new Map<string, Contact>()
  blocked = new Set<string>()
  visits: Visit[] = []
  policy: Policy = { level: 'standard', words: [] }
  kept = new Set<string>()
  hidden = new Set<string>()
  glance = new Set<string>()
  nickname = ''
  bio = ''
  references: Reference[] = []
  unavailable = false
  introduced = true
  post: AcceptPost = 'friends'
  constructor(warn: (msg: string) => void = () => {}) {
    this.warn = warn
  }
  async load(me: Member) {
    this.store = 'logbook:' + me.key
    const r = await readRecord<Snapshot>(this.store)
    this.unavailable = false
    if (!r) return
    this.blocked = new Set(r.blocked.filter((k) => sized(k, 32) && k !== me.key))
    this.contacts = new Map(
      r.contacts.filter(([k, c]) => sized(k, 32) && (!this.blocked.has(k) || c.local?.yes === false)),
    )
    for (const pin of r.pins) {
      if (
        !sized(pin.key, 32) ||
        !safeId(pin.islandId) ||
        !positive(pin.slot) ||
        pin.slot > 20000 ||
        pin.key === me.key ||
        this.blocked.has(pin.key)
      )
        continue
      this.pins.set(pin.key, pin)
      this.next = Math.max(this.next, pin.slot + 1)
    }
    this.references = (r.references ?? [])
      .filter(
        (x) =>
          sized(x.key, 32) &&
          sized(x.via, 32) &&
          sized(x.ref, 16) &&
          safeId(x.article) &&
          safeId(x.islandId) &&
          !this.blocked.has(x.key) &&
          !this.blocked.has(x.via),
      )
      .slice(0, 64)
    this.visits = r.visits.filter((v) => this.pins.has(v.key)).slice(0, 80)
    if (['standard', 'manual', 'strict'].includes(r.policy?.level)) this.policy = r.policy
    this.kept = new Set(r.kept)
    this.hidden = new Set(r.hidden)
    this.nickname = r.nickname
    this.bio = r.bio
    this.introduced = r.introduced !== false
    this.post = r.post === 'known' || r.post === 'off' ? r.post : 'friends'
  }
  persist() {
    if (!this.store) return Promise.resolve()
    // Snapshot before queueing so a later mutation cannot overwrite a block or a decision.
    const data: Snapshot = structuredClone({
      pins: [...this.pins.values()],
      visits: this.visits,
      contacts: [...this.contacts],
      blocked: [...this.blocked],
      policy: this.policy,
      kept: [...this.kept],
      hidden: [...this.hidden],
      nickname: this.nickname,
      bio: this.bio,
      introduced: this.introduced,
      post: this.post,
      references: this.references,
    })
    const op = this.saving.then(async () => {
      await saveRecord(this.store, data)
    })
    this.saving = op.catch(() => this.warn('本机空间不足，航海手记未能保存。'))
    return op
  }
  get unread() {
    return [...this.pins.values()].filter((x) => x.unseen).length
  }
  get requests() {
    return [...this.contacts.values()].filter((c) => relation(c) === 'incoming').length
  }
  state(key: string) {
    return relation(this.contacts.get(key))
  }
  isFriend(key: string) {
    return !this.blocked.has(key) && this.state(key) === 'friends'
  }
  see(m: Member, source: Arrival, via?: string, notify = true) {
    if (this.blocked.has(m.key) || !safeId(m.islandId) || !sized(m.key, 32)) return
    let pin = this.pins.get(m.key)
    if (!pin) {
      pin = {
        islandId: m.islandId,
        key: m.key,
        first: Date.now(),
        slot: this.next++,
        source,
        unseen: notify,
        via,
      }
      this.pins.set(m.key, pin)
      if (notify) this.notices.add(m.key)
    }
    if (pin.islandId !== m.islandId) return
    if (via && via !== m.key) pin.recent = via
    return pin
  }
  card(c: Card, via?: Member, kind: Arrival = 'card', notify = true) {
    return this.see(
      { key: c.owner, islandId: c.islandId },
      via?.key === c.owner ? 'met' : kind,
      via?.key === c.owner ? undefined : via?.key,
      notify,
    )
  }
  takeNews() {
    const count = [...this.notices].filter((k) => this.pins.get(k)?.unseen).length
    this.notices.clear()
    return count
  }
  visit(peer: Member, kind: Visit['kind']) {
    const pin = this.see(peer, kind === 'copy' ? 'copy' : 'met', undefined, false)
    if (!pin) return
    pin.unseen = false
    pin.visits = (pin.visits || 0) + 1
    pin.last = Date.now()
    this.visits.unshift({ key: peer.key, at: pin.last, kind })
    this.visits.length = Math.min(this.visits.length, 80)
    void this.persist().catch(() => {})
  }
  mark(key?: string) {
    for (const pin of this.pins.values()) if (!key || pin.key === key) pin.unseen = false
    return this.persist()
  }
  reference(m: Member, article: string, via: string) {
    if (
      !sized(m.key, 32) ||
      !sized(via, 32) ||
      !safeId(m.islandId) ||
      !safeId(article) ||
      this.blocked.has(m.key) ||
      this.blocked.has(via)
    )
      throw Error('这条出处不可用。')
    if (!this.references.some((r) => r.article === article && r.key === m.key && r.islandId === m.islandId)) {
      if (this.references.length >= 64) throw Error('出处簿已满，请先整理。')
      // A recommender can provide a pointer, never a new trusted island or an extract.
      this.references.unshift({
        key: m.key,
        islandId: m.islandId,
        article,
        via,
        at: Date.now(),
        ref: nonce(),
      })
    }
    return this.persist()
  }
  async block(key: string, yes = true) {
    if (!sized(key, 32)) throw Error('未找到此身份。')
    if (yes) {
      this.blocked.add(key)
      // Retain a negative revision so reconnecting after an unblock cannot
      // revive a previous friendship or erase a newer request.
      const contact = this.contacts.get(key)
      if (contact)
        this.contacts.set(key, {
          local: {
            rev: (contact.local?.rev ?? 0) + 1,
            yes: false,
            ticket: nonce(),
            answer: contact.remote?.ticket ?? '',
          },
        })
      this.pins.delete(key)
      this.references = this.references.filter((r) => r.key !== key && r.via !== key)
      this.visits = this.visits.filter((v) => v.key !== key)
      for (const list of [this.glance, this.kept, this.hidden])
        for (const id of list) if (id.startsWith(key + '/')) list.delete(id)
    } else this.blocked.delete(key)
    await this.persist()
  }
  name(text: string) {
    return label(text, this.policy)
  }
  reason(text: string) {
    return classify(text, this.policy)
  }
  media(key: string, hash: string) {
    const id = key + '/' + hash
    if (this.blocked.has(key) || this.hidden.has(id)) return 'hidden'
    if (this.glance.has(id)) return 'visible'
    if (this.policy.level === 'strict') return 'review'
    return this.kept.has(id) || (this.policy.level === 'standard' && this.isFriend(key))
      ? 'visible'
      : 'review'
  }
  async review(key: string, hash: string, op: 'peek' | 'keep' | 'hide' | 'reset') {
    if (!sized(hash, 32) || !sized(key, 32) || this.blocked.has(key)) throw Error('图片不可用。')
    const id = key + '/' + hash
    this.hidden.delete(id)
    this.glance.delete(id)
    if (op !== 'peek') this.kept.delete(id)
    if (op === 'hide') this.hidden.add(id)
    if (op === 'peek' || op === 'keep') this.glance.add(id)
    if (op === 'keep' && this.policy.level !== 'strict') this.kept.add(id)
    for (const set of [this.hidden, this.kept]) if (set.size > 512) set.delete(set.values().next().value!)
    await this.persist()
  }
  profile(nickname: string, bio: string) {
    const title = nickname ? checkPublic(nickname, '称呼', 16) : ''
    const note = bio ? checkPublic(bio, '简介', 80) : ''
    this.nickname = title
    this.bio = note
    return this.persist()
  }
  // Each end can declare only its own intent on an authenticated link. Respond
  // to the exact request nonce, never turn two crossed requests into consent.
  private send(p: Peer, w: Pledge) {
    if (p.link.features.includes('friend/1') && (!this.blocked.has(p.other.key) || !w.yes))
      p.link.send({ ...head('friend/1'), op: 'state', ...w })
  }
  connected(p: Peer) {
    const w = this.contacts.get(p.other.key)?.local
    if (w) this.send(p, w)
  }
  async change(m: Member, yes: boolean, p?: Peer) {
    const key = m.key
    if (!this.pins.has(key) || this.blocked.has(key) || (p && p.other.key !== key))
      throw Error('请先核对这位岛主。')
    const c = this.contacts.get(key) ?? {}
    const state = relation(c)
    if (yes && state !== 'incoming' && !p?.link.features.includes('friend/1'))
      throw Error('请与新版岛主连接后再送友书。')
    const w = { rev: (c.local?.rev ?? 0) + 1, yes, ticket: nonce(), answer: c.remote?.ticket ?? '' }
    c.local = w
    this.contacts.set(key, c)
    await this.persist()
    if (p && c.local === w) this.send(p, w)
  }
  async receive(p: Peer, m: Data, open: boolean) {
    const key = p.other.key
    if (this.blocked.has(key)) return
    if (m.op === 'ask' && matches(m, 'friend/1', 'op')) {
      if (open || this.isFriend(key))
        p.link.send({ ...head('friend/1'), op: 'about', nickname: this.nickname, bio: this.bio })
      else p.link.send({ ...head('friend/1'), op: 'private' })
      return
    }
    if (m.op === 'private' && matches(m, 'friend/1', 'op') && p.askedProfile) {
      p.askedProfile = false
      return '对方仅向好友提供简介。'
    }
    if (
      m.op === 'about' &&
      matches(m, 'friend/1', 'op nickname bio') &&
      textField(m.nickname, 16) &&
      textField(m.bio, 80)
    ) {
      const pin = this.pins.get(key)
      if (!pin || !p.askedProfile) return
      p.askedProfile = false
      pin.nickname = m.nickname
      pin.bio = m.bio
      await this.persist()
      return '岛主已回复简介。'
    }
    if (
      m.op !== 'state' ||
      !matches(m, 'friend/1', 'op rev yes ticket answer') ||
      !positive(m.rev) ||
      typeof m.yes !== 'boolean' ||
      !sized(m.ticket, 16) ||
      (m.answer !== '' && !sized(m.answer, 16))
    )
      return
    const c = this.contacts.get(key) ?? {}
    if (c.remote && (c.remote.rev >= m.rev || c.remote.ticket === m.ticket)) return
    const before = relation(c)
    c.remote = { rev: m.rev, yes: m.yes, ticket: m.ticket, answer: m.answer }
    this.contacts.set(key, c)
    if (!m.yes && c.local?.yes && (before === 'friends' || m.answer === c.local.ticket)) {
      await this.change(p.other, false, p)
    } else await this.persist()
    const after = relation(c)
    if (after !== before)
      return after === 'incoming'
        ? '云港收到一封友书。'
        : after === 'friends'
          ? '双方已结为好友。'
          : '好友关系已更新。'
  }
}
