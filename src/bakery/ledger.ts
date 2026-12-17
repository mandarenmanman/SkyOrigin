import {
  createIdentity,
  exact,
  hash,
  nonce,
  sign,
  sized,
  utf8,
  verify,
  worldId,
  type Identity,
} from '../net/protocol.ts'

// A self-contained rehearsal. None of these keys or signatures is usable for
// jade/1, admission or any change to a player's stock.
const domain = 'SkyOrigin/bakery-rehearsal/1'
const basket = 10
const people = ['baker', 'carpenter', 'boat'] as const
type Role = (typeof people)[number]
export type Cast = Record<Role, Identity>
type Tokens = [number, string, string][] // number, baker's seal, optional transfer from carpenter
export type Scenario = { run: string; baker: string; carpenter: string; boat: string; tokens: Tokens }
export const events = {
  bake2: [510, '两炉面包出炉', 'baker'],
  B01: [540, '木匠领走三篮', 'baker'],
  signB: [541, '木匠签收 B01', 'carpenter'],
  lunch: [570, '居民取用十个', 'baker'],
  C01: [600, '船夫领走五篮，随后断线', 'baker'],
  note: [600, '船夫只留言，改日再取', 'boat'],
  signC: [605, '船夫重连，签收 C01', 'boat'],
  wait: [605, '船夫未能重连，继续等候', 'baker'],
  dispute: [605, '船夫报告少货，保留异议', 'boat'],
  bake3: [630, '三炉出炉，保存交接快照', 'baker'],
  supper: [660, '补算居民取用二十个', 'baker'],
  home: [900, '岛主回岛核对账本', 'baker'],
} as const
export type Action = keyof typeof events
export type Entry = {
  n: number
  prev: string
  at: number
  action: Action
  batch: string
  tickets: number[]
  quantity: number
  request: string
  signature: string
}
export type Balances = {
  bread: number
  reserved: number
  pending: number
  settled: number
  disputed: number
  made: number
  eaten: number
  delivered: number
  flour: number
  wood: number
}
export type Account = Balances & { n: number; at: number; prev: string; phase: Action | 'begin' }
export type Snapshot = { state: Account; signature: string }
export type Journal = { story: Scenario; entries: Entry[]; checkpoint?: Snapshot }
export type Game = { cast: Cast; log: Journal }

function requireProof(value: unknown): asserts value {
  if (!value) throw new Error('未能核对演练签名、批次或库存，未修改记录。')
}
const digest = async (data: unknown[]) => hash(utf8.encode(JSON.stringify(data)))
const base = (s: Scenario) => [domain, worldId, s.run, s.baker, s.carpenter, s.boat]
const seal = (s: Scenario, n: number) => [...base(s), 'issue', n, basket, s.carpenter]
const transfer = (s: Scenario, n: number, sig: string) => [...base(s), 'transfer', n, sig, s.boat]
const numbers = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => i + a)
export async function setup(): Promise<Game> {
  const [baker, carpenter, boat] = await Promise.all(people.map((role) => createIdentity(role)))
  const story: Scenario = {
    run: nonce(),
    baker: baker.key,
    carpenter: carpenter.key,
    boat: boat.key,
    tokens: [],
  }
  story.tokens = await Promise.all(
    numbers(1, 8).map(async (n): Promise<Tokens[number]> => {
      const sig = await sign(baker, seal(story, n))
      return [n, sig, n <= 3 ? '' : await sign(carpenter, transfer(story, n, sig))]
    }),
  )
  return { cast: { baker, carpenter, boat }, log: { story, entries: [] } }
}

async function initial(s: Scenario): Promise<Account> {
  requireProof(
    exact(s, 'run baker carpenter boat tokens') &&
      sized(s.run, 16) &&
      new Set(people.map((r) => s[r])).size === 3 &&
      people.every((r) => sized(s[r], 32)) &&
      s.tokens.length === 8,
  )
  for (let i = 0; i < 8; i++) {
    const t = s.tokens[i]
    requireProof(
      Array.isArray(t) && t.length === 3 && t[0] === i + 1 && (await verify(s.baker, seal(s, t[0]), t[1])),
    )
    requireProof(i < 3 ? t[2] === '' : await verify(s.carpenter, transfer(s, t[0], t[1]), t[2]))
  }
  return {
    n: 0,
    at: 480,
    prev: await digest([...base(s), s.tokens]),
    phase: 'begin',
    bread: 100,
    reserved: 80,
    pending: 0,
    settled: 0,
    disputed: 0,
    made: 0,
    eaten: 0,
    delivered: 0,
    flour: 10,
    wood: 5,
  }
}
export function choices(state: Account): Action[] {
  switch (state.phase) {
    case 'begin':
      return ['bake2']
    case 'bake2':
      return ['B01']
    case 'B01':
      return ['signB']
    case 'signB':
      return ['lunch']
    case 'lunch':
      return ['C01', 'note']
    case 'C01':
      return ['signC', 'wait', 'dispute']
    case 'signC':
    case 'dispute':
    case 'wait':
    case 'note':
      return ['bake3']
    case 'bake3':
      return ['supper']
    case 'supper':
      return ['home']
    case 'home':
      return []
  }
}
function manifest(state: Account, action: Action) {
  requireProof(choices(state).includes(action))
  const first = action === 'B01' || action === 'signB'
  const second = action === 'C01' || action === 'signC' || action === 'dispute'
  const batch = first ? 'B01' : second ? 'C01' : ''
  const tickets = first ? numbers(1, 3) : second ? numbers(4, 8) : []
  return {
    n: state.n + 1,
    prev: state.prev,
    at: events[action][0],
    action,
    batch,
    tickets,
    quantity: tickets.length * basket,
  }
}
const line = (s: Scenario, e: Omit<Entry, 'request' | 'signature'>) => [
  ...base(s),
  e.n,
  e.prev,
  e.at,
  e.action,
  e.batch,
  e.tickets,
  e.quantity,
]
const body = (s: Scenario, e: Omit<Entry, 'signature'>) => [...line(s, e), e.request]
const customer = (action: Action) => (action === 'B01' ? 'carpenter' : action === 'C01' ? 'boat' : undefined)

async function createEntry(game: Game, state: Account, action: Action): Promise<Entry> {
  const {
    cast,
    log: { story: s },
  } = game
  const m = manifest(state, action)
  const recipient = customer(action)
  const request = recipient ? await sign(cast[recipient], [...line(s, m), 'request']) : ''
  const e = { ...m, request }
  return { ...e, signature: await sign(cast[events[action][2]], body(s, e)) }
}
function balance(state: Account, e: Entry): Account {
  const a = { ...state, n: e.n, at: e.at, phase: e.action }
  if (e.action === 'bake2' || e.action === 'bake3') {
    const ovens = e.action === 'bake2' ? 2 : 3
    a.wood -= ovens
    a.flour -= 2 * ovens
    a.made += ovens * basket
    a.bread += ovens * basket
  } else if (e.action === 'lunch' || e.action === 'supper') {
    const meal = e.action === 'lunch' ? 10 : 20
    a.eaten += meal
    a.bread -= meal
  } else if (customer(e.action)) {
    a.reserved -= e.quantity
    a.bread -= e.quantity
    a.delivered += e.quantity
    a.pending += e.tickets.length
  } else if (e.action === 'signB' || e.action === 'signC') {
    a.pending -= e.tickets.length
    a.settled += e.tickets.length
  } else if (e.action === 'dispute') {
    a.pending -= e.tickets.length
    a.disputed += e.tickets.length
  }
  requireProof(
    a.flour >= 0 &&
      a.wood >= 0 &&
      a.pending >= 0 &&
      a.reserved >= 0 &&
      a.bread >= a.reserved + 20 &&
      100 + a.made === a.bread + a.eaten + a.delivered &&
      a.delivered + a.reserved === 80 &&
      (a.pending + a.disputed + a.settled) * basket === a.delivered,
  )
  return a
}
async function apply(s: Scenario, state: Account, e: Entry) {
  requireProof(
    exact(e, 'n prev at action batch tickets quantity request signature') && Object.hasOwn(events, e.action),
  )
  const expected = manifest(state, e.action)
  requireProof(JSON.stringify(line(s, e)) === JSON.stringify(line(s, expected)))
  const recipient = customer(e.action)
  requireProof(
    recipient ? await verify(s[recipient], [...line(s, e), 'request'], e.request) : e.request === '',
  )
  requireProof(await verify(s[events[e.action][2]], body(s, e), e.signature))
  return { ...balance(state, e), prev: await digest([...body(s, e), e.signature]) }
}
function checkpoint(s: Scenario, a: Account) {
  return [
    ...base(s),
    'checkpoint',
    a.n,
    a.at,
    a.phase,
    a.prev,
    a.bread,
    a.reserved,
    a.pending,
    a.settled,
    a.disputed,
    a.made,
    a.eaten,
    a.delivered,
    a.flour,
    a.wood,
  ]
}
// Duplicate packets must be byte-for-byte equivalent in the signed representation.
// A second result for a previously committed index is never used to advance the clock.
export async function replay(log: Journal, fromSnapshot = false) {
  const { story: s, entries, checkpoint: cp } = log
  let state = await initial(s)
  const history = [state]
  const seen = new Map<number, string>()
  const unique: Entry[] = []
  for (const e of entries) {
    requireProof(exact(e, 'n prev at action batch tickets quantity request signature'))
    const fingerprint = JSON.stringify([...body(s, e), e.signature])
    if (seen.has(e.n)) {
      requireProof(seen.get(e.n) === fingerprint)
      continue
    }
    requireProof(e.n === unique.length + 1 && unique.length < 12)
    seen.set(e.n, fingerprint)
    unique.push(e)
  }
  if (cp) {
    const a = cp.state
    requireProof(
      a.phase === 'bake3' &&
        a.at === 630 &&
        [6, 7].includes(a.n) &&
        unique[a.n - 1]?.action === 'bake3' &&
        (await verify(s.baker, checkpoint(s, a), cp.signature)),
    )
    if (fromSnapshot) {
      // Reconnect the snapshot to this exact signed event prefix before skipping its effects.
      for (const e of unique.slice(0, a.n)) {
        requireProof(e.prev === state.prev)
        state = { ...state, prev: await digest([...body(s, e), e.signature]) }
      }
      requireProof(state.prev === a.prev)
      state = { ...a }
      history.splice(0, 1, state)
    }
  }
  for (const e of unique.slice(state.n)) {
    state = await apply(s, state, e)
    if (cp && state.n === cp.state.n)
      requireProof(JSON.stringify(checkpoint(s, state)) === JSON.stringify(checkpoint(s, cp.state)))
    history.push(state)
  }
  return { state, history }
}
export async function advanceBakery(game: Game, action: Action): Promise<Journal> {
  const { state } = await replay(game.log)
  const e = await createEntry(game, state, action)
  const next = await apply(game.log.story, state, e)
  const log = { ...game.log, entries: [...game.log.entries, e] }
  if (action === 'bake3')
    log.checkpoint = { state: next, signature: await sign(game.cast.baker, checkpoint(log.story, next)) }
  return log
}
export async function reconcile(log: Journal) {
  const { state } = await replay(log)
  const resumed = await replay(log, true)
  const again = await replay({ ...log, entries: [...log.entries, ...log.entries.filter((e) => e.batch)] })
  const key = (a: Account) => JSON.stringify(checkpoint(log.story, a))
  requireProof(key(state) === key(resumed.state) && key(state) === key(again.state))
  return state
}
