import type { Harbor } from '../net/harbor'
import type { Island } from '../state'
import type { Pane } from '../panels'
import { esc, item, row, hint } from '../ui'
import { yard } from '../trade/model'
import ferry from '../assets/cloud-ferry.svg'

export function portNews(h: Harbor) {
  const log = h.logbook
  const calls = [...h.peers.values()].filter((p) => p.request).length
  const mail =
    log.requests +
    calls +
    Number(!!h.introductions?.invite) +
    Number(!!h.finder?.incoming) +
    Number(!!h.relay?.contact.incoming)
  const trade = h.trade.unread
  const news = [
    h.introductions.invite
      ? row('port:intro', '有人请朋友牵线', '先核对身份，再决定是否连接。', item('mail'))
      : '',
    h.finder.incoming ? row('find:home', '收到连接申请', '等你确认', item('mail')) : '',
    h.relay.contact.incoming ? row('relay:home', '收到社区联系', '在中继中核对', item('mail')) : '',
    calls + log.requests
      ? row(
          'port:deck',
          '有客到 · ' + (calls + log.requests) + ' 件待办',
          '处理登岛请求与友书',
          item('people'),
        )
      : '',
    h.post.unread
      ? row('port:mail', '收到留言 · ' + h.post.unread + ' 封', '打开信箱，核对寄信岛主', item('mail'))
      : '',
    trade ? row('trade:ledger', '货栈新消息 · ' + trade + ' 封', '核对来货与回单', item('bag')) : '',
  ].join('')
  return { mail, trade, news }
}
export function dockPane(s: Island, h?: Harbor): Pane {
  const stats = h ? portNews(h) : undefined
  const log = h?.logbook
  const cap = yard(s)
  const boat = 60 - (Math.floor(s.seconds) % 60)
  const door = (id: string, image: string, title: string, detail: string, notice = 0) =>
    `<button class="port-door" data-do="${id}">${item(image)}<b>${title}</b><small>${detail}</small>${notice ? '<em>' + notice + '</em>' : ''}</button>`
  const berths = h?.inviteSlots ?? []
  const level = (s.freight?.level ?? 0) + 1
  return {
    title: '云港',
    wide: true,
    body:
      `<div class="port-line"><img alt="" src="${ferry}"><div><strong>${cap.name} · ${['初', '二', '三'][level - 1]}级</strong><small>${h ? { open: '公开', quiet: '隐居', closed: '封闭' }[h.mode] + ' · ' + h.peers.size + ' 座岛相连' : '本机游玩'}　载量 ${cap.capacity} 份</small></div>
    <button class="yard-go" data-do="trade:yard">${item('build')}${level === 3 ? '查看船坞' : '扩建云港'}</button></div>` +
      (stats?.news ? '<div class="port-inbox">' + stats.news + '</div>' : '') +
      '<div class="port-doors">' +
      door(
        'atlas:home',
        'compass',
        '云海图',
        log?.unread ? '飞艇带回新线索' : (log?.pins.size ?? 0) + ' 座岛屿',
        log?.unread,
      ) +
      door('port:deck', 'people', '来访管理', '好友与足迹', stats?.mail) +
      door('trade:home', 'bag', '商船货栈', (s.freight?.lines.length ?? 0) + ' 条商业航线', stats?.trade) +
      '</div>' +
      `<button type="button" class="port-berths" data-do="world:home"><span>${h?.certified ? '邀请泊位' : '受邀小世界'}<small>${h?.certified ? esc(h.logbook.name(h.certified.name)) : '仅邀请新成员占泊位'}</small></span><span class="moorings">${Array.from(
        { length: 6 },
        (_, i) => {
          const slot = berths.find((b) => b.slot === i + 1)
          return `<i class="${slot ? (slot.active ? 'busy' : 'old') : ''}" aria-label="第${i + 1}泊位，${slot ? (slot.active ? '已开通' : '停用') : '空闲'}">${i + 1}</i>`
        },
      ).join('')}</span></button>` +
      '<div class="port-menu">' +
      row('find:home', '自动发现好友', '本机双开或公共中继', item('compass')) +
      row('net:chart', '航图 · 好友联机', '连接、接待与诊断', item('island')) +
      row('port:safety', '内容防护', '图片审核、过滤与屏蔽', item('settings')) +
      row('net:copies', '离岛代管', '书架、画廊与限时漫游', item('book')) +
      row('port:profile', '我的名片', '查看广播范围与称呼', item('scroll')) +
      row(
        'port:mail',
        '云港信箱',
        h?.post.unread
          ? '新信 ' + h.post.unread + ' 封'
          : h?.post.queued
            ? '待发 ' + h.post.queued + ' 封'
            : '重连后投递留言',
        item('mail'),
      ) +
      row(
        'talk:home',
        '在线聊天',
        h?.chats.unread.size || h?.chats.inbox.size ? '有新消息' : '私聊与群聊',
        item('mail'),
      ) +
      row('jade:list', '我的玉牌', '签发、转赠与签收', item('jade')) +
      row('shop:home', '桂婶的面包铺', '店铺备货与麦穗印', item('bread')) +
      row('plan:detour', '水域岛运粮图', '送小麦到磨坊', item('wheat')) +
      row('album', '岛屿明信片', '收好沿途风景', item('camera')) +
      row('story', '两只碗', '听雨岛借宿的那一夜', item('jade')) +
      row('port:references', '出处簿', (log?.references.length ?? 0) + ' 条书页线索', item('book')) +
      row('port:book', '岛屿名册', '好友、收藏与线索', item('scroll')) +
      '</div>' +
      hint('送木船正在返航 · ' + boat + ' 分钟后送来 ' + (s.roots.includes('ridge') ? 4 : 3) + ' 份木材。'),
  }
}
