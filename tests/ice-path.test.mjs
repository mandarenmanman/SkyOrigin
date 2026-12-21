import assert from 'node:assert/strict'
import test from 'node:test'
import { getEventListeners } from 'node:events'
import { collectAddresses } from '../src/net/direct.ts'
import { candidateKind, Metrics } from '../src/net/metrics.ts'

const host = 'a=candidate:1 1 udp 50 private.local 1234 typ host\r\n'
const mapped = 'a=candidate:2 1 udp 60 192.0.2.1 5678 typ srflx raddr 0.0.0.0 rport 0\r\n'
function fixture(lines = host) {
  const stop = new AbortController()
  const pc = Object.assign(new EventTarget(), {
    iceGatheringState: 'gathering',
    signalingState: 'stable',
    localDescription: { sdp: 'v=0\r\n' + lines },
  })
  function done() {
    assert.equal(getEventListeners(pc, 'icecandidate').length, 0)
    assert.equal(getEventListeners(pc, 'icegatheringstatechange').length, 0)
    assert.equal(getEventListeners(stop.signal, 'abort').length, 0)
  }
  return { pc, stop, done }
}
test('跨网探测已取得映射，另一接口未结束收集时仍能签发同一份完整描述', async () => {
  const { pc, stop, done } = fixture()
  const pending = collectAddresses(pc, true, stop.signal, 1000, 8)
  pc.localDescription.sdp += mapped
  pc.dispatchEvent(new Event('icecandidate'))
  pc.localDescription.sdp += mapped.replace('5678', '5679')
  pc.dispatchEvent(new Event('icecandidate'))
  assert.deepEqual(await pending, { state: 'partial', sdp: pc.localDescription.sdp })
  done()
})
test('已收集到映射但遗漏候选事件，最迟到期时仍可发送。收齐后无需再等', async () => {
  for (const complete of [true, false]) {
    const { pc, stop, done } = fixture()
    const pending = collectAddresses(pc, true, stop.signal, 8, 200)
    pc.localDescription.sdp += mapped
    if (complete) {
      pc.iceGatheringState = 'complete'
      pc.dispatchEvent(new Event('icegatheringstatechange'))
    }
    assert.deepEqual(await pending, {
      state: complete ? 'complete' : 'partial',
      sdp: pc.localDescription.sdp,
    })
    done()
  }
})
test('没有映射或未同意探测时，仍在收集的描述不能提前发送。空描述不可发送', async () => {
  for (const [lines, probe] of [
    [host, true],
    [mapped, false],
    ['', true],
  ]) {
    const { pc, stop, done } = fixture(lines)
    if (!lines) pc.iceGatheringState = 'complete'
    await assert.rejects(collectAddresses(pc, probe, stop.signal, 8, 1))
    done()
  }
  const { pc, stop, done } = fixture(host)
  pc.iceGatheringState = 'complete'
  assert.equal((await collectAddresses(pc, false, stop.signal)).state, 'complete')
  done()
})
test('取消和关闭立即撤销收集，延迟回调不能重启协商', async () => {
  for (const before of [true, false]) {
    const { pc, stop, done } = fixture(host + mapped)
    if (before) stop.abort()
    const pending = collectAddresses(pc, true, stop.signal)
    stop.abort()
    pc.iceGatheringState = 'complete'
    pc.dispatchEvent(new Event('icegatheringstatechange'))
    await assert.rejects(pending, /取消/)
    done()
  }
})
test('网络路径只保留类型。导出的四端诊断不包含路径详情和地址', () => {
  const metrics = new Metrics()
  const direct = metrics.begin('signal', 'public', true)
  direct.path.local = candidateKind('prflx')
  direct.path.remote = candidateKind('srflx')
  assert.equal(candidateKind('192.0.2.1'), 'unknown')
  assert.equal(metrics.begin('signal', 'local', true).path.probe, false)
  assert.equal(metrics.begin('file').path.method, 'file')
  assert.equal(metrics.begin('signal').path.method, 'community')
  assert.equal(direct.path.probe, true)
  assert.ok(!JSON.stringify(metrics.report(true)).includes('srflx'))
  assert.ok(metrics.report(true).direct.every((d) => !('path' in d)))
  assert.equal(metrics.report(false).mode, 'opt-in')
})
test('寻找结束后导出仍反映本次用过信令。清空历史且没有活动连接时恢复严格模式', () => {
  const metrics = new Metrics()
  assert.equal(metrics.report(false).mode, 'strict')
  metrics.signal.attempted++
  assert.equal(metrics.report(false).mode, 'opt-in')
  const attempt = metrics.begin('signal', 'public', true)
  attempt.stage = 'connected'
  metrics.reset()
  assert.equal(metrics.report(false).mode, 'opt-in')
  attempt.stage = 'ended'
  metrics.reset()
  assert.equal(metrics.report(false).mode, 'strict')
  assert.equal(metrics.report(true).mode, 'opt-in')
})
test('寻找中途清零后，后续心跳或离开通告仍计入自愿信令', () => {
  for (const field of ['sent', 'received', 'sentBytes', 'receivedBytes']) {
    const metrics = new Metrics()
    metrics.signal.attempted++
    metrics.reset()
    metrics.signal[field]++
    assert.equal(metrics.report(false).mode, 'opt-in')
    metrics.reset()
    assert.equal(metrics.report(false).mode, 'strict')
  }
})
