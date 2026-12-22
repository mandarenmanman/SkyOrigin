import { signatureOK } from '../net/identity.ts'
import {
  head,
  matches,
  nonce,
  positive,
  protocol,
  sign,
  sized,
  textField,
  verify,
  worldId,
  type Data,
  type Identity,
  type Header,
} from '../net/protocol.ts'
import type { Peer } from '../net/harbor.ts'
import { readRecord, saveRecord } from '../net/vault.ts'
import { clean } from './content.ts'

export type AcceptPost = 'friends' | 'known' | 'off'
type Note = Header & {
  op: 'note'
  from: string
  to: string
  at: number
  id: string
  text: string
  signature: string
}
type Status = 'queued' | 'stored' | 'declined' | 'received'
export type Envelope = { ref: string; note: Note; status: Status; unread: boolean }
type Box = { entries: Envelope[]; seen: string[] }
const fields = (m: Omit<Note, 'signature'>) => [
  protocol,
  worldId,
  'mail/1',
  'note',
  m.from,
  m.to,
  m.at,
  m.id,
  m.text,
]
const tag = (from: string, id: string) => from + '/' + id
const header = () => head('mail/1')
const blank = (): Box => ({ entries: [], seen: [] })
export async function checkNote(value: unknown, source: string, target: string) {
  if (!matches(value, 'mail/1', 'op from to at id text signature')) return false
  const note = value as Note
  return (
    note.op === 'note' &&
    note.from === source &&
    note.to === target &&
    source !== target &&
    sized(note.from, 32) &&
    sized(note.to, 32) &&
    positive(note.at) &&
    note.at <= 8640000000000000 &&
    sized(note.id, 16) &&
    textField(note.text, 300) &&
    !!note.text.trim() &&
    signatureOK(note.signature) &&
    (await verify(source, fields(note), note.signature))
  )
}
// This is an outbox on the author's device. No third party receives even a
// forwarding copy. Exchange only an opaque ticket until the recipient opts in.
export class Postbox {
  private me: Identity
  private allowed: (key: string) => boolean
  private known: (key: string) => boolean
  private contact: (key: string) => Peer | undefined
  private update: (msg: string) => void
  private box = blank()
  private saving = Promise.resolve()
  private store: (data: Box) => Promise<unknown>
  constructor(
    me: Identity,
    known: (key: string) => boolean,
    allowed: (key: string) => boolean,
    contact: (key: string) => Peer | undefined,
    update: (msg: string) => void,
    store: (data: Box) => Promise<unknown> = (data) => saveRecord('post:' + me.key, data),
  ) {
    this.me = me
    this.known = known
    this.allowed = allowed
    this.contact = contact
    this.update = update
    this.store = store
  }
  async load() {
    await this.restore(await readRecord<Box>('post:' + this.me.key))
  }
  async restore(data?: Box) {
    if (!data) return
    const entries: Envelope[] = []
    const refs = new Set<string>()
    for (const e of data.entries.slice(0, 100)) {
      if (
        !sized(e.ref, 16) ||
        refs.has(e.ref) ||
        !['received', 'queued', 'stored', 'declined'].includes(e.status)
      )
        continue
      const incoming = e.status === 'received'
      const peer = incoming ? e.note.from : e.note.to
      if (
        !this.known(peer) ||
        !(await checkNote(e.note, incoming ? peer : this.me.key, incoming ? this.me.key : peer))
      )
        continue
      entries.push(e)
      refs.add(e.ref)
    }
    this.box = {
      entries,
      seen: data.seen.filter((v) => typeof v === 'string' && v.length === 66).slice(0, 512),
    }
  }
  private run<T>(task: () => Promise<T>) {
    const next = this.saving.then(task)
    this.saving = next.then(
      () => {},
      () => {},
    )
    return next
  }
  private async commit(entries: Envelope[], seen = this.box.seen) {
    const next = { entries, seen }
    await this.store(next)
    this.box = next
  }
  get entries() {
    return this.box.entries
  }
  get unread() {
    return this.entries.filter((e) => e.unread).length
  }
  get queued() {
    return this.entries.filter((e) => e.status === 'queued').length
  }
  private append(entry: Envelope) {
    const incoming = entry.status === 'received'
    const entries = [entry, ...this.entries]
    const same = entries.filter((e) => (e.status === 'received') === incoming)
    if (same.length > (incoming ? 60 : 40)) {
      const old = same.reverse().find((e) => !e.unread && e.status !== 'queued')
      if (!old) throw Error('信箱已满，请先整理留言。')
      entries.splice(entries.indexOf(old), 1)
    }
    return entries
  }
  private request(entry: Envelope) {
    const { to, id } = entry.note
    const p = this.contact(to)
    if (entry.status === 'queued' && this.known(to) && p?.link.active && p.link.features.includes('mail/1'))
      p.link.send({ ...header(), op: 'offer', id })
  }
  connected(p: Peer) {
    for (const e of this.entries) if (e.note.to === p.other.key) this.request(e)
  }
  send(to: string, raw: string) {
    return this.run(async () => {
      if (!this.known(to) || to === this.me.key || !sized(to, 32)) throw Error('收件人的身份尚未核实。')
      if (
        this.queued >= 24 ||
        this.entries.filter((e) => e.status === 'queued' && e.note.to === to).length >= 4
      )
        throw Error('最多暂存 24 封待发留言，每人最多 4 封。')
      const text = raw.trim()
      if (!text || !textField(text, 300) || clean(text) !== text.normalize('NFC'))
        throw Error('请填写 1 到 300 字的纯文字，不含异常字符。')
      const body = {
        ...header(),
        op: 'note' as const,
        from: this.me.key,
        to,
        at: Date.now(),
        id: nonce(),
        text,
      }
      const note = { ...body, signature: await sign(this.me, fields(body)) }
      const entry: Envelope = { note, ref: nonce(), status: 'queued', unread: false }
      if (!this.known(to)) throw Error('对方目前不可联系。')
      await this.commit(this.append(entry))
      this.request(entry)
      return entry.ref
    })
  }
  read(ref: string) {
    return this.run(async () => {
      if (this.entries.some((e) => e.ref === ref && e.unread))
        await this.commit(this.entries.map((e) => (e.ref === ref ? { ...e, unread: false } : e)))
    })
  }
  retry(ref: string) {
    const e = this.entries.find((e) => e.ref === ref)
    if (e) this.request(e)
  }
  remove(ref: string) {
    return this.run(() => this.commit(this.entries.filter((e) => e.ref !== ref)))
  }
  forget(key: string) {
    return this.run(() => this.commit(this.entries.filter((e) => e.note.from !== key && e.note.to !== key)))
  }
  receive(p: Peer, m: Data) {
    return this.run(async () => {
      const key = p.other.key
      if (
        !this.known(key) ||
        this.contact(key) !== p ||
        !p.link.features.includes('mail/1') ||
        !sized(m.id, 16)
      )
        return
      const id = m.id
      const reply = (op: string) => {
        if (this.known(key)) p.link.send({ ...header(), op, id })
      }
      const control = matches(m, 'mail/1', 'op id')
      if ((m.op === 'offer' && control) || m.op === 'note') {
        const stamp = tag(key, id)
        if (this.box.seen.includes(stamp)) {
          reply('stored')
          return
        }
        if (
          !this.allowed(key) ||
          this.unread >= 60 ||
          this.entries.filter((e) => e.unread && e.note.from === key).length >= 4
        ) {
          reply('declined')
          return
        }
        if (m.op === 'offer') {
          reply('ready')
          return
        }
        if (!(await checkNote(m, key, this.me.key)) || !this.known(key) || !this.allowed(key)) return
        const e: Envelope = { note: m as Note, ref: nonce(), status: 'received', unread: true }
        await this.commit(this.append(e), [stamp, ...this.box.seen].slice(0, 512))
        reply('stored')
        if (this.known(key)) this.update('云港收到一封新留言。')
        return
      }
      if (!control) return
      const e = this.entries.find((e) => e.note.id === id && e.note.to === key && e.status === 'queued')
      if (!e) return
      if (m.op === 'ready') {
        p.link.send(e.note)
        return
      }
      if (m.op !== 'stored' && m.op !== 'declined') return
      const status = m.op
      await this.commit(this.entries.map((old) => (old === e ? { ...old, status } : old)))
      this.update(status === 'stored' ? '留言已送达。' : '对方暂不收信，留言已停发。')
    })
  }
}
