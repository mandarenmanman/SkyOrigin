import type { Harbor } from './harbor'
import type { Stage } from './metrics'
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
export function diagnostics(h: Harbor): Pane {
  const report = h.metrics.report(h.relay.enabled || !!h.finder.room)
  const { cards: c, signal: t, direct: attempts } = report
  const download =
    'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(report, null, 2))
  const mode = h.finder.room
    ? h.finder.room.scope === 'local'
      ? '本机发现'
      : '公共中继'
    : h.relay.enabled
      ? '允许社区信令'
      : '严格直连'
  return {
    title: '连接诊断',
    back: 'net:chart',
    body:
      `<h3 class="subtitle">${mode} · ${h.peers.size} 座直连</h3>
    <article><b>名片核对</b><p>收录 ${c.accepted} · 重复 ${c.duplicate} · 旧版 ${c.stale}<br>缺证 ${c.missing} · 冲突 ${c.conflict} · 无效 ${c.invalid}</p></article>
    <article><b>发现与社区信令</b><p>尝试 ${t.attempted} · 探测 ${t.probed} · 已核验 ${t.authenticated}<br>登记与续期 ${t.registrations} · 联系 ${t.requests} · 异常 ${t.failures}</p>
    <small>发 ${bytes(t.sentBytes)} · 收 ${bytes(t.receivedBytes)}</small></article>` +
      '<h3 class="subtitle">最近直连 · ' +
      attempts.length +
      '</h3>' +
      (report.rejectedFiles ? hint('未通过核对的连接文件 ' + report.rejectedFiles + ' 份') : '') +
      (attempts
        .map(
          (a) => `<article><b>${a.route === 'file' ? '文件协商' : '中继协商'} · ${stages[a.stage]}</b>
      <p>${a.transport === 'unknown' ? 'WebRTC' : a.transport.toUpperCase()}${a.handshakeMs ? ' · 身份核对 ' + a.handshakeMs + ' ms' : ''}${a.failure ? ' · ' + a.failure : ''}</p>
      <small>发 ${a.sent} 条 · ${bytes(a.sentBytes)}　收 ${a.received} 条 · ${bytes(a.receivedBytes)}<br>名片发 ${a.cardsOut} 张，收 ${a.cardsIn} 张</small></article>`,
        )
        .join('') || hint('未尝试直连。仅在本页打开期间统计。')) +
      hint('最近 16 次直连，仅计应用消息字节。连接目标可在对方详情里查看。报告不含地址、身份、岛名或正文。') +
      group(
        btn('net:metrics', '刷新', 'alt'),
        '<a class="btn" id="diagnostics" download="SkyOrigin-connection.json" href="' +
          download +
          '">保存报告</a>',
      ) +
      btn('net:resetMetrics', '清除本次统计', 'alt'),
  }
}
