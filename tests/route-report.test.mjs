import test from 'node:test'
import assert from 'node:assert/strict'
import { Metrics } from '../src/net/metrics.ts'
import { compareReports } from '../scripts/check-route.mjs'

function session() {
  const endpoints = Array.from({ length: 4 }, () => new Metrics())
  for (let i = 0; i < 3; i++) {
    const a = endpoints[i],
      b = endpoints[i + 1]
    const ok = { stage: 'ended', handshakeMs: 5, transport: 'udp' }
    Object.assign(a.begin('file'), ok, {
      sent: 3,
      received: 2,
      sentBytes: 900 + i,
      receivedBytes: 380 + i,
      cardsOut: 1,
    })
    Object.assign(b.begin('file'), ok, {
      sent: 2,
      received: 3,
      sentBytes: 380 + i,
      receivedBytes: 900 + i,
      cardsIn: 1,
    })
    if (i === 2) b.cards.missing++
    else b.cards.accepted++
  }
  return endpoints.map((m) => m.report(false))
}
test('四端诊断只接受严格直连、三段双向流量相符且末端缺证的对照流程', () => {
  const reports = session()
  assert.deepEqual(compareReports(reports), [])
  for (const edit of [
    (r) => r.pop(),
    (r) => r.reverse(),
    (r) => (r[0].mode = 'opt-in'),
    (r) => (r[3].cards.missing = 0),
    (r) => r[1].signal.sentBytes++,
    (r) => r[1].direct.reverse(),
    (r) => (r[1].direct[0].route = 'signal'),
    (r) => (r[2].direct[1].stage = 'failed'),
    (r) => r[0].direct[0].cardsOut++,
    (r) => r[2].direct[0].sentBytes++,
    (r) => r[3].direct[0].received++,
    (r) => (r[1].direct[0].receivedBytes = NaN),
    (r) => r[1].cards.conflict++,
    (r) => r[2].cards.duplicate++,
  ]) {
    const data = structuredClone(reports)
    edit(data)
    assert.ok(compareReports(data).length)
  }
})
test('诊断对照拒绝附带任意字段或原始报错，输出不回显正文', () => {
  for (const edit of [
    (r) => (r[0].address = 'secret'),
    (r) => (r[1].direct[0].failure = 'secret'),
    (r) => (r[3].signal.text = 'secret'),
    (r) => (r[2].cards.name = 'secret'),
  ]) {
    const data = session()
    edit(data)
    const messages = compareReports(data).join(' ')
    assert.match(messages, /格式不符/)
    assert.doesNotMatch(messages, /secret/)
  }
})
