import {
  head,
  matches,
  nonce,
  positive,
  protocol,
  sign,
  sized,
  textField,
  utf8,
  verify,
  worldId,
  type Header,
  type Identity,
} from '../net/protocol.ts'
export type Pair = [string, string]
export type Roster = [string, Pair[]]
export type Body = string | Pair | Roster
export type ChatOp = 'invite' | 'accept' | 'decline' | 'text' | 'leave' | 'state' | 'end' | 'remove'
export type Letter = Header & {
  op: ChatOp
  room: string
  rev?: number
  from: string
  to: string
  body: Body
  id: string
  signature: string
}
export type GroupState = Letter & { op: 'state'; body: Roster; rev: number }
export const roomId = (key: string) => key + '.' + nonce()
export const owner = (room: string) => room.split('.')[0]
export const direct = (m: Pick<Letter, 'type' | 'op'>) =>
  m.type === 'chat/1' || ['invite', 'accept', 'decline'].includes(m.op)
const content = (x: unknown) => textField(x, 4096) && !!x.trim() && utf8.encode(x).length <= 4096
const pair = (x: Body): x is Pair => Array.isArray(x) && x.length === 2 && typeof x[1] === 'string'
function valid(m: Letter) {
  const group = m.type === 'group/1',
    body = m.body
  if (group && !positive(m.rev)) return false
  if (
    typeof m.room !== 'string' ||
    m.room.split('.').length !== 2 ||
    !sized(owner(m.room), 32) ||
    !sized(m.room.split('.')[1], 16) ||
    !sized(m.id, 16) ||
    !sized(m.from, 32)
  )
    return false
  if (direct(m) ? !sized(m.to, 32) || m.to === m.from : m.to !== 'group') return false
  if (!group && ![m.to, m.from].includes(owner(m.room))) return false
  if (['invite', 'remove', 'end', 'state'].includes(m.op) && owner(m.room) !== m.from) return false
  if (['accept', 'decline'].includes(m.op) && owner(m.room) !== m.to) return false
  switch (m.op) {
    case 'invite':
      return group ? textField(body, 32) && !!body.trim() : body === 'dm'
    case 'accept':
    case 'decline':
      return sized(body, 16)
    case 'text':
      return group ? pair(body) && sized(body[0], 16) && content(body[1]) : content(body)
    case 'leave':
      return group ? owner(m.room) !== m.from && sized(body, 16) : body === ''
    case 'remove':
      return group && pair(body) && sized(body[0], 32) && body[0] !== m.from && sized(body[1], 16)
    case 'end':
      return group && body === ''
    case 'state': {
      if (
        !group ||
        !Array.isArray(body) ||
        body.length !== 2 ||
        !textField(body[0], 32) ||
        !body[0].trim() ||
        !Array.isArray(body[1])
      )
        return false
      const members = body[1]
      return (
        members.length <= 128 &&
        members.every((p) => Array.isArray(p) && p.length === 2 && sized(p[0], 32) && sized(p[1], 16)) &&
        new Set(members.map((p) => p[0])).size === members.length &&
        members.some((p) => p[0] === m.from && p[1] === m.room.split('.')[1])
      )
    }
    default:
      return false
  }
}
function fields(m: Omit<Letter, 'signature'>, session?: Pair) {
  const list = [
    protocol,
    m.worldId,
    m.type,
    m.op,
    m.room,
    ...(m.type === 'group/1' ? [m.rev] : []),
    m.id,
    m.from,
    m.to,
    m.body,
  ]
  if (direct(m)) {
    if (!session) throw new Error('缺少本次直连凭证')
    list.push(...session)
  }
  return list
}
export async function letter(
  me: Identity,
  room: string,
  op: ChatOp,
  body: Body,
  rev?: number,
  to = 'group',
  session?: Pair,
): Promise<Letter> {
  const m = {
    ...head(rev === undefined ? 'chat/1' : 'group/1'),
    op,
    room,
    ...(rev === undefined ? {} : { rev }),
    id: nonce(),
    from: me.key,
    to,
    body,
  }
  if (!valid({ ...m, signature: '' }))
    throw new Error('请检查收件人或内容。消息最多 4096 字节，群名最多 32 字。')
  return { ...m, signature: await sign(me, fields(m, session)) }
}
export async function checkLetter(input: unknown, session?: Pair, world = worldId) {
  if (
    !matches(input, 'chat/1', 'op room id from to body signature', world) &&
    !matches(input, 'group/1', 'op room rev id from to body signature', world)
  )
    return false
  const m = input as Letter
  return valid(m) && (!direct(m) || !!session) && verify(m.from, fields(m, session), m.signature)
}
