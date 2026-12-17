import {
  hash,
  nonce,
  sign,
  verify,
  utf8,
  sized,
  positive,
  exact,
  textField,
  type Identity,
  type Member,
} from '../net/protocol.ts'

export const rules = 'SkyOrigin/Admission-1'
type Seal = [key: string, signature: string]
export type Genesis = {
  world: string
  name: string
  seed: string
  founders: string[]
  tickets: string[]
  seals: Seal[]
}
export type Kind = 'join' | 'cancel' | 'exit'
export type Motion = {
  kind: Kind
  sender: string
  target: string
  slot: number
  version: number
  token: string
  signature: string
  claim: string
  votes: Seal[]
}
export type Book = { schema: string; genesis: Genesis; log: Motion[]; proposal: Motion | null }
export type Citizen = Member & { inviter: string; slot: number; active: boolean }
export type State = {
  citizens: Map<string, Citizen>
  versions: Map<string, number>
  headers: string[]
  genesisHash: string
  head: string
  ready: boolean
}
export type Lock = (scope: string, digest: string) => Promise<void>

function ensure(ok: unknown, message = '未通过入会凭证校验'): asserts ok {
  if (!ok) throw new Error(message)
}
const sum = (fields: unknown[]) => hash(utf8.encode(JSON.stringify(fields)))
const idFor = (key: string, seed: string) => sum([rules, 'world', key, seed])
const initial = (g: Genesis, slot: number) => [
  rules,
  g.world,
  'first',
  g.founders[0],
  g.founders[slot],
  slot,
  1,
]
const foundations = (g: Genesis) => [rules, g.world, 'genesis', g.name, g.seed, g.founders, g.tickets]
const request = (g: Genesis, root: string, p: Motion) => [
  rules,
  g.world,
  root,
  p.kind,
  p.sender,
  p.target,
  p.slot,
  p.version,
  p.token,
]
const claim = (g: Genesis, root: string, p: Motion) => [rules, g.world, root, 'claim', p.target, p.signature]
const choice = (g: Genesis, s: State, p: Motion) =>
  sum([...request(g, s.genesisHash, p), p.signature, p.claim, s.headers.length, s.head])
const vote = (g: Genesis, s: State, digest: string) => [
  rules,
  g.world,
  s.genesisHash,
  'vote',
  1,
  s.headers.length,
  s.head,
  digest,
]
const keyOK = (k: unknown): k is string => sized(k, 32)
function citizen(world: string, key: string, inviter: string, slot: number): Citizen {
  return { key, inviter, slot, active: true, islandId: 'i-' + world + '-' + key }
}
export function berth(s: State, sender: string, slot: number) {
  return [...s.citizens.values()].find((c) => c.inviter === sender && c.slot === slot)
}
async function checkSeals(g: Genesis, seals: Seal[], fields: unknown[]) {
  ensure(Array.isArray(seals) && seals.length <= 4)
  const seen = new Set<string>()
  for (const seal of seals) {
    ensure(
      Array.isArray(seal) && seal.length === 2 && g.founders.includes(seal[0]) && !seen.has(seal[0]),
      '重复或未授权的见证人',
    )
    ensure(await verify(seal[0], fields, seal[1]), '见证签名无效')
    seen.add(seal[0])
  }
}
async function validateGenesis(g: Genesis): Promise<State> {
  ensure(
    exact(g, 'world name seed founders tickets seals') &&
      sized(g.seed, 16) &&
      textField(g.name, 16) &&
      g.name.trim(),
  )
  ensure(
    Array.isArray(g.founders) &&
      g.founders.length === 4 &&
      new Set(g.founders).size === 4 &&
      g.founders.every(keyOK),
    '需要四位不同的创始成员',
  )
  ensure((await idFor(g.founders[0], g.seed)) === g.world, '世界标识不符')
  ensure(Array.isArray(g.tickets) && g.tickets.length === 3)
  for (let i = 1; i <= 3; i++)
    ensure(await verify(g.founders[0], initial(g, i), g.tickets[i - 1]), '首批邀请签名无效')
  await checkSeals(g, g.seals, foundations(g))
  ensure(
    g.seals.some(([k]) => k === g.founders[0]),
    '缺少创世玩家签名',
  )
  const root = await sum(foundations(g))
  const ready = g.seals.length === 4
  const citizens = new Map<string, Citizen>()
  if (ready)
    g.founders.forEach((key, i) => citizens.set(key, citizen(g.world, key, i ? g.founders[0] : '', i)))
  return { citizens, versions: new Map(), headers: [root], genesisHash: root, head: root, ready }
}
async function validateMotion(g: Genesis, s: State, p: Motion) {
  ensure(s.ready, '创世记录尚未签齐')
  ensure(
    exact(p, 'kind sender target slot version token signature claim votes') &&
      ['join', 'cancel', 'exit'].includes(p.kind) &&
      keyOK(p.target) &&
      sized(p.token, 16) &&
      positive(p.version),
  )
  ensure(s.citizens.get(p.sender)?.active, '发起人不具备成员资格')
  if (p.kind === 'exit') {
    ensure(p.target === p.sender && p.slot === 0 && p.version === 1 && p.claim === '')
  } else {
    ensure(p.target !== p.sender && Number.isInteger(p.slot) && p.slot >= 1 && p.slot <= 6, '邀请名额无效')
    ensure(!berth(s, p.sender, p.slot), '这个泊位已经使用过')
    ensure(p.version === (s.versions.get(p.sender + ':' + p.slot) ?? 1), '邀请版本过旧')
    if (p.kind === 'join') ensure(!s.citizens.has(p.target), '此账号已消耗过一次入会资格')
    if (p.kind === 'cancel') ensure(p.claim === '')
  }
  ensure(await verify(p.sender, request(g, s.genesisHash, p), p.signature), '申请签名无效')
  if (p.kind === 'join') {
    if (p.claim !== '') ensure(await verify(p.target, claim(g, s.genesisHash, p), p.claim), '认领签名无效')
    else ensure(Array.isArray(p.votes) && p.votes.length === 0, '尚未认领，不可见证')
  }
  const digest = await choice(g, s, p)
  await checkSeals(g, p.votes, vote(g, s, digest))
  return digest
}
export async function audit(book: Book): Promise<State> {
  ensure(
    exact(book, 'schema genesis log proposal') &&
      book.schema === rules &&
      Array.isArray(book.log) &&
      book.log.length <= 1024,
    '文件不是兼容的世界记录',
  )
  const g = book.genesis,
    s = await validateGenesis(g)
  for (const p of book.log) {
    const digest = await validateMotion(g, s, p)
    ensure(p.votes.length >= 3, '历史记录不足三位见证人签署')
    if (p.kind === 'join') s.citizens.set(p.target, citizen(g.world, p.target, p.sender, p.slot))
    if (p.kind === 'cancel') s.versions.set(p.sender + ':' + p.slot, p.version + 1)
    if (p.kind === 'exit') s.citizens.get(p.sender)!.active = false
    s.head = digest
    s.headers.push(digest)
  }
  if (book.proposal) await validateMotion(g, s, book.proposal)
  return s
}
export async function found(me: Identity, name: string, others: string[]): Promise<Book> {
  const seed = nonce()
  const g: Genesis = {
    world: await idFor(me.key, seed),
    name: name.trim(),
    seed,
    founders: [me.key, ...others],
    tickets: [],
    seals: [],
  }
  ensure(others.length === 3 && new Set(g.founders).size === 4 && others.every(keyOK), '请选三名不同的朋友')
  for (let i = 1; i <= 3; i++) g.tickets.push(await sign(me, initial(g, i)))
  g.seals.push([me.key, await sign(me, foundations(g))])
  const book = { schema: rules, genesis: g, log: [], proposal: null }
  await audit(book)
  return book
}
export async function propose(
  base: Book,
  me: Identity,
  kind: Kind,
  target: string,
  slot: number,
): Promise<Book> {
  const s = await audit(base)
  const previous = base.proposal
  ensure(
    !previous ||
      (kind === 'cancel' &&
        previous.kind === 'join' &&
        previous.sender === me.key &&
        previous.slot === slot &&
        previous.target === target),
    '请先完成当前申请',
  )
  const p: Motion = {
    kind,
    sender: me.key,
    target,
    slot,
    version: s.versions.get(me.key + ':' + slot) ?? 1,
    token: previous?.token ?? nonce(),
    signature: '',
    claim: '',
    votes: [],
  }
  p.signature = await sign(me, request(base.genesis, s.genesisHash, p))
  await validateMotion(base.genesis, s, p)
  return { ...base, proposal: p }
}
export function canSign(book: Book, key: string) {
  const g = book.genesis,
    p = book.proposal
  if (g.seals.length < 4)
    return g.founders.includes(key) && !g.seals.some(([k]) => k === key) ? '签署创世记录' : ''
  if (!p) return ''
  if (p.kind === 'join' && !p.claim) return p.target === key ? '认领这份邀请' : ''
  return g.founders.includes(key) && !p.votes.some(([k]) => k === key) ? '见证本次申请' : ''
}
function commit(book: Book) {
  if (book.proposal && book.proposal.votes.length >= 3) {
    book.log.push(book.proposal)
    book.proposal = null
  }
  return book
}
export async function endorse(base: Book, me: Identity, lock: Lock) {
  const book = structuredClone(base)
  const s = await audit(book)
  const g = book.genesis,
    p = book.proposal
  ensure(canSign(book, me.key), '当前身份无需签署，或已签署过')
  if (!s.ready) {
    await lock(g.world + ':genesis', s.genesisHash)
    g.seals.push([me.key, await sign(me, foundations(g))])
  } else if (p) {
    if (p.kind === 'join' && !p.claim) p.claim = await sign(me, claim(g, s.genesisHash, p))
    else {
      const digest = await choice(g, s, p)
      // Lock the height across different parents too, before issuing any vote.
      await lock(g.world + ':1:' + s.headers.length, digest)
      p.votes.push([me.key, await sign(me, vote(g, s, digest))])
    }
  }
  return commit(book)
}
function joinSeals(a: Seal[], b: Seal[]) {
  for (const seal of b) if (!a.some(([key]) => key === seal[0])) a.push(seal)
}
// All parties can carry and merge independently signed copies. Votes do not change
// the block digest, so distinct qualifying sets for the same decision agree.
export async function merge(local: Book | undefined, incoming: Book): Promise<Book> {
  const right = structuredClone(incoming)
  const b = await audit(right)
  if (!local) return commit(right)
  const left = structuredClone(local)
  const a = await audit(left)
  for (let i = 0; i < Math.min(a.headers.length, b.headers.length); i++)
    ensure(a.headers[i] === b.headers[i], '历史冲突，保留原记录')
  if (a.headers.length > b.headers.length) throw new Error('不能用旧进度替代已确认历史')
  if (a.headers.length < b.headers.length) return commit(right)
  joinSeals(left.genesis.seals, right.genesis.seals)
  const p = left.proposal,
    q = right.proposal
  if (!p) left.proposal = q
  else if (q) {
    if (p.signature !== q.signature) {
      if (q.votes.length >= 3) return commit(right)
      ensure(
        q.kind === 'cancel' &&
          p.kind === 'join' &&
          q.sender === p.sender &&
          q.target === p.target &&
          q.token === p.token &&
          q.slot === p.slot,
        '同一轮存在不同申请，请等待三份见证确认',
      )
      left.proposal = q
    } else {
      if (!p.claim) p.claim = q.claim
      joinSeals(p.votes, q.votes)
    }
  }
  await audit(left)
  return commit(left)
}
