// Offline comparison for the four-device, one-public-card exercise in PLAYTEST.md.
import { readFile, stat } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { exact, parse } from '../src/net/protocol.ts'

const roles = ['甲', '乙', '丙', '丁']
const totals = 'sent received sentBytes receivedBytes'
const signals = totals + ' attempted probed authenticated registrations requests failures'
const cards = 'accepted stale duplicate missing invalid conflict'
const link = 'route stage failure transport handshakeMs ' + totals + ' cardsOut cardsIn'
const natural = (n) => Number.isSafeInteger(n) && n >= 0
const counts = (o, fields) => exact(o, fields) && Object.values(o).every(natural)
const safeLimit = 32 * 1024

function validate(r) {
  return (
    exact(r, 'format mode rejectedFiles cards signal direct') &&
    r.format === 'SkyOrigin/ConnectionReport-1' &&
    ['strict', 'opt-in'].includes(r.mode) &&
    natural(r.rejectedFiles) &&
    counts(r.cards, cards) &&
    counts(r.signal, signals) &&
    Array.isArray(r.direct) &&
    r.direct.length <= 16 &&
    r.direct.every(
      (t) =>
        exact(t, link) &&
        ['file', 'signal'].includes(t.route) &&
        ['gathering', 'exchanging', 'checking', 'connected', 'ended', 'failed', 'cancelled'].includes(
          t.stage,
        ) &&
        ['', '身份未核验', '地址未就绪', '通道未建立'].includes(t.failure) &&
        ['unknown', 'udp', 'tcp'].includes(t.transport) &&
        ('handshakeMs ' + totals + ' cardsOut cardsIn').split(' ').every((k) => natural(t[k])),
    )
  )
}
export function compareReports(reports) {
  if (reports.length !== 4) return ['请按甲、乙、丙、丁的顺序提供四份报告。']
  const problems = []
  for (const [i, r] of reports.entries()) {
    const warn = (msg) => problems.push(roles[i] + '端' + msg)
    if (!validate(r)) {
      warn('格式不符，或包含诊断规范之外的字段。请重新导出。')
      continue
    }
    if (r.mode !== 'strict' || Object.values(r.signal).some((n) => n !== 0))
      warn('本轮有社区信令或未采用严格直连。')
    if (r.rejectedFiles) warn('存在无法核验的连接文件。')
    if (r.direct.length !== [1, 2, 2, 1][i]) warn('连接次数与单次接力不符。请核对顺序，使用新测试档重试。')
    for (const t of r.direct) {
      if (t.route !== 'file' || !['connected', 'ended'].includes(t.stage) || !t.handshakeMs || t.failure)
        warn('未完成文件直连互认。' + (t.failure || '请检查连接阶段。'))
    }
    if (
      r.cards.accepted !== [0, 1, 1, 0][i] ||
      r.cards.missing !== (i === 3 ? 1 : 0) ||
      r.cards.duplicate ||
      r.cards.stale ||
      r.cards.invalid ||
      r.cards.conflict
    )
      warn('名片收录、等待补证或去重计数不符。')
  }
  if (problems.length) return problems
  for (let i = 0; i < 3; i++) {
    // Reports are newest-first. On each intermediate device the incoming hop happened first.
    const a = reports[i].direct[0],
      b = reports[i + 1].direct.at(-1)
    const hop = roles[i] + '→' + roles[i + 1]
    if (a.cardsOut !== 1 || b.cardsIn !== 1 || a.cardsIn || b.cardsOut)
      problems.push(hop + ' 未按单向转发一张名片。')
    if (
      a.sent !== 3 ||
      b.sent !== 2 ||
      a.sent !== b.received ||
      b.sent !== a.received ||
      a.sentBytes !== b.receivedBytes ||
      b.sentBytes !== a.receivedBytes ||
      !a.sentBytes ||
      !b.sentBytes
    )
      problems.push(hop + ' 两端的握手和名片消息数或字节数不匹配。')
  }
  return problems
}

async function load(path) {
  const info = await stat(path)
  if (!info.isFile() || info.size > safeLimit) throw new Error()
  return parse(await readFile(path, 'utf8'), safeLimit)
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = process.argv.slice(2)
  try {
    const data = files.length === 4 ? await Promise.all(files.map(load)) : []
    const errors = compareReports(data)
    if (errors.length) {
      console.error(errors.join('\n'))
      process.exitCode = 1
    } else {
      console.log('四端报告一致。三段互认、逐站一张名片、末端等待补证、社区信令零流量。')
      console.log('只检查导出计数的一致性。实际设备与网段、签名原件和补证后界面仍需在现场核对。')
    }
  } catch {
    console.error('无法读取报告。请使用四份原始 JSON，每份至多 32 KiB。')
    process.exitCode = 1
  }
}
