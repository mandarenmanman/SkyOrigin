import { turnLimitHint } from './turn'
import type { Harbor } from './harbor'
import type { Attempt, Stage } from './metrics'
import type { Pane } from '../panels'
import { button as btn, group, hint } from '../ui'

const stages: Record<Stage, string> = {
  gathering: '收集地址',
  exchanging: '交换地址',
  checking: '身份核对',
  connected: '已互认',
  failed: '连接失败',
  cancelled: '已取消',
  ended: '已结束',
}
const bytes = (n: number) => (n < 1024 ? n + ' B' : (n / 1024).toFixed(1) + ' KiB')
const methods = {
  passage: '朋友牵线',
  file: '文件协商',
  community: '自建中继',
  local: '本机发现',
  public: '公共中继',
}
const kinds = {
  unknown: '未报告',
  host: '主机地址',
  srflx: '映射地址',
  prflx: '对端探测地址',
  relay: '中转地址',
}
export function pathNote(a: Attempt) {
  const path = a.path
  const lines: string[] = []
  if (path.recovering) lines.push('网络暂时中断，正在等待原连接恢复')
  if (path.restored) lines.push('原连接已恢复 ' + path.restored + ' 次')
  if (path.reconnected) lines.push('已自动重连并重新核验身份')
  if (path.roundTrip !== undefined)
    lines.push(
      '消息往返 · ' +
        (path.roundTrip === 0 ? '测量中…' : path.roundTrip < 0 ? '超时' : path.roundTrip + ' ms'),
    )
  if (path.turn) {
    lines.push(path.turn === 'turn-only' ? '仅用 TURN 中转' : '直连优先，允许 TURN')
    lines.push(
      '中转地址 · ' +
        (path.localRelay ? '本机有' : '本机未获得') +
        ' · ' +
        (path.remoteRelay ? '对方有' : '未收到对方中转地址'),
    )
    if (a.stage === 'failed' && !path.localRelay)
      lines.push(turnLimitHint(path.turnLimit) ?? '请检查 TURN 地址、凭据、有效期及服务是否可达。')
    else if (a.stage === 'failed' && a.failure === '通道未建立')
      lines.push('请确认双方使用可互通的中转服务。')
  } else if (path.method === 'public' || path.method === 'passage') {
    if (!path.probe) lines.push('公网地址探测未开启')
    else if (path.gathering === 'pending' && a.stage === 'gathering') lines.push('正在探测公网地址')
    else {
      lines.push(
        '映射地址 · ' +
          (path.localMapping ? '本机有' : '本机无') +
          ' · ' +
          (path.remoteMapping ? '对方有' : '未收到对方映射'),
      )
      if (path.gathering === 'partial') lines.push('收集尚未结束，已使用可用的映射地址')
    }
  }
  if (a.stage === 'connected' || a.stage === 'ended') {
    lines.push('后量子混合加密 · 双签名已核验')
    const relayed = path.local === 'relay' || path.remote === 'relay'
    if (path.relayProtocol !== 'unknown') lines.push('本机到中转服务器 · ' + path.relayProtocol.toUpperCase())
    lines.push(
      '建连路径 · ' + (relayed ? 'TURN 中转<br>' : '') + kinds[path.local] + ' → ' + kinds[path.remote],
    )
  } else if (!path.turn && path.method === 'public' && a.stage === 'failed' && a.failure === '通道未建立') {
    if (!path.probe) lines.push('如果不在同一网络，请双方勾选跨网尝试后再连接。')
    else if (path.localMapping && path.remoteMapping)
      lines.push('双方都有映射地址，但直连未打通。可换网络或双方启用 TURN。')
    else lines.push('缺少一方或双方的映射地址，可换网络或在同一局域网重试。')
  }
  return lines.length ? '<p>' + lines.join('<br>') + '</p>' : ''
}
export function peerSummary(h: Harbor) {
  const via = [...h.peers.values()].filter((p) => p.link.relayed).length
  if (via > 0 && via === h.peers.size) return via + ' 座中转'
  return h.peers.size - via + ' 座直连' + (via ? ' · ' + via + ' 座中转' : '')
}
export function diagnostics(h: Harbor): Pane {
  const report = h.metrics.report(h.relay.enabled || !!h.finder.room)
  const { cards: c, signal: t } = report
  const attempts = h.metrics.attempts
  const download =
    'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report, null, 2))
  const mode = h.finder.room
    ? h.finder.room.scope === 'local'
      ? '本机发现'
      : '公共中继'
    : h.relay.enabled
      ? '允许社区信令'
      : '未在寻找好友'
  return {
    title: '连接诊断',
    back: 'net:chart',
    body:
      `<h3 class="subtitle">${mode} · ${peerSummary(h)}</h3>
    <article><b>名片核对</b><p>收录 ${c.accepted} · 重复 ${c.duplicate} · 旧版 ${c.stale}<br>缺证 ${c.missing} · 冲突 ${c.conflict} · 无效 ${c.invalid}</p></article>
    <article><b>发现与社区信令</b><p>尝试 ${t.attempted} · 探测或订阅 ${t.probed} · 异常 ${t.failures}<br>社区节点互认 ${t.authenticated} · 登记/续期 ${t.registrations} · 联系 ${t.requests}</p>
    <small>发 ${bytes(t.sentBytes)} · 收 ${bytes(t.receivedBytes)}</small></article>` +
      '<h3 class="subtitle">最近连接 · ' +
      attempts.length +
      '</h3>' +
      (report.rejectedFiles ? hint('未通过核对的连接文件 ' + report.rejectedFiles + ' 份') : '') +
      (attempts
        .map(
          (a) => `<article><b>${methods[a.path.method]} · ${stages[a.stage]}</b>
      <p>${a.transport === 'unknown' || a.path.relayProtocol !== 'unknown' ? 'WebRTC' : a.transport.toUpperCase()}${a.handshakeMs ? ' · 身份核对 ' + a.handshakeMs + ' ms' : ''}${a.failure ? ' · ' + a.failure : ''}</p>
      ${pathNote(a)}<small>发 ${a.sent} 条 · ${bytes(a.sentBytes)}　收 ${a.received} 条 · ${bytes(a.receivedBytes)}<br>名片发 ${a.cardsOut} 张，收 ${a.cardsIn} 张</small></article>`,
        )
        .join('') || hint('未尝试连接。仅在本页打开期间统计。')) +
      ([...h.peers.values()].some((p) => p.link.features.includes('echo/1'))
        ? btn('net:measure', '测量往返延迟') +
          hint('向支持测速的在线朋友各发一条测试消息。数字越低，互动响应越快。')
        : '') +
      hint('映射地址不能证明跨网。最近 16 次连接只统计应用消息。报告不含地址、路径详情、身份或正文。') +
      group(
        btn('net:metrics', '刷新', 'alt'),
        '<a class="btn" id="diagnostics" download="SkyOrigin-connection.json" href="' +
          download +
          '">保存报告</a>',
      ) +
      btn('net:resetMetrics', '清除本次统计', 'alt'),
  }
}
