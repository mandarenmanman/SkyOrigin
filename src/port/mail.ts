import { button as btn, group, esc, item, hint, row } from '../ui'
import type { Harbor } from '../net/harbor'
import type { Pane } from '../panels'
import { marker } from './chart'
import { prose } from './reading'
import type { Envelope } from './post'
const status = { stored: '已送达', queued: '待双方重连', received: '已收', declined: '对方暂不收信' }
const mail = 'port:mail'
const time = (at: number) =>
  new Date(at).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
function other(e: Envelope) {
  return e.status === 'received' ? e.note.from : e.note.to
}
function label(h: Harbor, key: string) {
  const m = marker(h, key)
  return esc(m?.name ?? '岛主') + ' · ' + esc(key.slice(0, 7)) + '…'
}
function summary(h: Harbor, e: Envelope) {
  return row(
    'port:letter:' + e.ref,
    (e.unread ? '新 · ' : '') + (e.status === 'received' ? '来自 ' : '寄往 ') + label(h, other(e)),
    time(e.note.at) + ' · ' + status[e.status],
    item('mail'),
  )
}
export function mailbox(h: Harbor, screen: string, sailing: boolean): Pane {
  const [, op, key] = screen.split(':')
  const box = h.post
  if (op === 'write') {
    const m = marker(h, key)
    if (m?.pin && m.state !== 'unknown')
      return {
        title: '给岛主留言',
        back: sailing ? 'close' : 'port:card:' + key,
        body:
          '<article><b>寄给 ' +
          label(h, key) +
          '</b></article>' +
          '<label class="field" for="post-note">留言 · 最多 300 字<textarea rows="5" id="post-note" maxlength="300" placeholder="写下这次远航的见闻……"></textarea></label>' +
          hint('先保存在本机。双方在新版游戏中重新联机，且对方允许收信时，才会传送正文。代管人不代收。') +
          hint('对方默认只接收好友留言。请勿填写私人联系方式。') +
          btn('port:send:' + key, '封好并投递'),
      }
  }
  const e = box.entries.find((e) => e.ref === key)
  if (op === 'remove' && e)
    return {
      title: '删除留言',
      back: 'port:letter:' + key,
      body:
        hint('将删除本机的这封留言并停止重试。已经送出或正在传送的内容无法追回。') +
        btn('port:discard:' + key, '确认删除', 'danger'),
    }
  if (op === 'letter' && e) {
    const target = other(e)
    const retry = e.status === 'queued' && h.byKey(target)?.link.features.includes('mail/1')
    return {
      title: e.status === 'received' ? '来信' : '寄出的留言',
      back: sailing ? 'close' : mail,
      body:
        '<article><b>' +
        label(h, target) +
        '</b><p>' +
        time(e.note.at) +
        ' · ' +
        status[e.status] +
        '</p><div class="prose">' +
        prose(e.note.text, target) +
        '</div></article>' +
        (e.status === 'stored'
          ? hint('对方设备已确认保存，尚不代表对方已读。')
          : e.status === 'queued'
            ? hint('待双方联机且允许收信后再次投递。')
            : e.status === 'declined'
              ? hint('对方的收信设置或信箱容量暂不允许投递，本封已停发。')
              : '') +
        (retry ? btn('port:retry:' + key, '再试一次', 'alt') : '') +
        (sailing
          ? btn('close', '回到岛上')
          : group(btn('port:write:' + target, '再写一封'), btn('port:card:' + target, '查看岛屿', 'alt')) +
            btn('port:remove:' + key, '删除本机留言', 'danger')),
    }
  }
  const received = box.entries.filter((e) => e.status === 'received')
  const sent = box.entries.filter((e) => e.status !== 'received')
  return {
    title: '云港信箱',
    back: 'dock',
    body:
      hint(
        '新信 ' +
          box.unread +
          ' 封 · 待发 ' +
          box.queued +
          ' 封。保留最近 60 封来信和 40 封寄信，优先留下未读与待发。',
      ) +
      group(btn('port:book', '选岛主留言'), btn('port:safety', '收信设置', 'alt')) +
      '<h3 class="subtitle">来信 · ' +
      received.length +
      '</h3>' +
      (received.map((m) => summary(h, m)).join('') || hint('还没有来信。')) +
      '<h3 class="subtitle">寄出 · ' +
      sent.length +
      '</h3>' +
      (sent.map((m) => summary(h, m)).join('') || hint('可从已核实的岛屿详情或代管书架给岛主留言。')),
  }
}
