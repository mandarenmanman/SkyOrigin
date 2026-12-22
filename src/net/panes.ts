import { prose, title as safeTitle } from '../port/reading'
import { current } from './copies'
import { group, row, button as btn, hint, esc, item, icon } from '../ui'
import type { Pane } from '../panels'
import { toggle } from '../workshop'
import type { Island } from '../state'
import type { Harbor, Peer } from './harbor'
import type { Cache } from './postcards'
import type { PublicView } from './visit'
import type { Photo } from '../photos'
import { worldId } from './protocol'
import { diagnostics, peerSummary } from './diagnostics'
const action = (name: string) => 'net:' + name
const back = action('chart')
const label = (name: string) => '<h3 class="subtitle">' + name + '</h3>'
const short = (s: string) => esc(s.slice(0, 8) + '…' + s.slice(-6))
const contact = (key: string) => '<code class="fingerprint">' + esc(key) + '</code>'
export const form = (title: string) =>
  '<label class="field">' +
  title +
  '<textarea id="incoming" spellcheck="false" maxlength="48000" placeholder="粘贴完整内容，或从文件载入"></textarea></label><label class="file-label">从本机读取文件<input type="file" id="receive-file" accept=".json,application/json"></label>'
export function exportCode(content: string, kind: string) {
  return (
    '<textarea readonly id="outgoing" class="outgoing" aria-label="待交付内容">' +
    esc(content) +
    '</textarea>' +
    group(
      btn('net:copy', '复制内容', 'alt'),
      '<a class="btn" download="SkyOrigin-' +
        kind +
        '.json" href="data:application/json;charset=utf-8,' +
        encodeURIComponent(content) +
        '">保存文件</a>',
    )
  )
}
function chartRow(h: Harbor, id: string) {
  const p = h.peers.get(id)
  const conflict = h.chart.conflicts.has(id)
  const status = p?.link.trace.path.recovering
    ? '网络中断 · 等待恢复'
    : p?.visiting === 'granted'
      ? '可访问 · 只读'
      : p?.visiting === 'waiting'
        ? '等待岛主同意'
        : p
          ? p.link.relayed
            ? 'TURN 中转 · 身份已核验'
            : '可连接 · 身份已核验'
          : '已发现 · 在线状态未知'
  return row(
    'net:peer:' + id,
    esc(h.name(id)),
    conflict ? '名片冲突，已暂停转发' : status,
    item('island'),
    p?.request ? '<span class="tag">申请登岛</span>' : icon('arrow'),
  )
}
const modes = { open: '公开', quiet: '隐居', closed: '封闭' }
export function chartPane(h: Harbor): Pane {
  const call = h.relay.contact.current
  const find = h.finder
  const known = new Set([...h.peers.keys(), ...h.chart.cards.keys()])
  const connecting = h.pending || h.candidate
  const active = h.mode !== 'closed'
  const requests = [...h.peers.values()].filter((p) => p.request)
  return {
    title: '云港 · 航图',
    back: 'dock',
    body:
      requests.map((p) => requestRow(h, p)).join('') +
      (h.introductions.invite ? row('port:intro', '有人请朋友牵线', '核对本次连接', item('mail')) : '') +
      row(
        'atlas:home',
        '展开云海图',
        h.logbook.unread ? '新线索 · ' + h.logbook.unread + ' 座岛' : '查看岛屿、足迹和商路',
        item('compass'),
      ) +
      (h.logbook.requests
        ? row('port:deck', '待回友书 · ' + h.logbook.requests, '查看好友申请', item('mail'))
        : '') +
      (h.trade.unread
        ? row('trade:ledger', '货栈来信 · ' + h.trade.unread, '核对货单与回执', item('bag'))
        : '') +
      (active
        ? row(
            'find:home',
            find.incoming ? (find.current?.turn ? '好友申请连接 · TURN' : '好友申请直连') : '自动发现好友',
            find.current
              ? '查看本次申请'
              : find.room
                ? '正在寻找 · 已发现 ' + find.room.peers.size + ' 人'
                : '本机双开或公共中继，无需交换文件。',
            item('compass'),
          )
        : '') +
      (call
        ? row(
            'relay:home',
            h.relay.contact.incoming ? '有人想与你联系' : '正在协商直连',
            '查看本次联系',
            item('mail'),
          )
        : '') +
      row(
        'talk:home',
        '在线聊天',
        h.chats.inbox.size
          ? '有 ' + h.chats.inbox.size + ' 份邀请'
          : h.chats.unread.size
            ? '有新消息'
            : '私聊和群聊',
        item('mail'),
      ) +
      row(
        'net:settings',
        '接待方式 · ' + modes[h.mode],
        h.mode === 'closed'
          ? '已停止联机'
          : (h.mode === 'open' ? '转发公开名片' : '不发布本岛名片') +
              ' · ' +
              (h.photos ? '允许看图' : '未开放看图'),
        item('settings'),
      ) +
      (call || find.current
        ? ''
        : connecting
          ? btn('net:pair', '继续交换连接文件')
          : active
            ? group(btn('net:offer', '发起直连'), btn('net:import', '接收文件', 'alt'))
            : '') +
      (h.info ? hint(esc(h.info)) : '') +
      (call
        ? ''
        : row(
            'relay:home',
            '社区中继',
            h.relay.enabled ? '仅信令 · 选择节点与分享范围' : '社区节点未启用 · 可导入入口',
            item('compass'),
          )) +
      label('附近岛屿　' + peerSummary(h)) +
      ([...known].map((id) => chartRow(h, id)).join('') ||
        hint('航图还是空的。打开「自动发现好友」或手动交换连接文件。')) +
      row(
        'net:members',
        h.certified ? '已见证成员' : '测试组成员',
        h.certified
          ? '本世界的正式成员'
          : h.chart.pending.size
            ? '有 ' + h.chart.pending.size + ' 张名片等待补证'
            : '查看身份指纹，导入已核对的成员凭证',
        item('scroll'),
      ) +
      row('net:copies', '书架代管', '核对授权、阅读指定给你的副本。', item('book')) +
      row(
        'shop:home',
        '桂婶的面包铺',
        h.shop.stamps.size ? '行囊里有 ' + h.shop.stamps.size + ' 张印' : '请桂婶备货，向朋友留印。',
        item('bread'),
      ) +
      row('jade:list', '我的玉牌', '查看我签发和收下的承诺。', item('jade')) +
      row('net:metrics', '连接诊断', '查看地址探测、实际路径和消息收发。', item('scroll')) +
      hint(
        h.relay.enabled || find.room
          ? '发现节点只转交协商信息。实际数据路径请看连接诊断。'
          : '当前未开启好友发现或社区信令。连接不消耗邀请名额。',
      ),
  }
}
function requestRow(h: Harbor, p: Peer) {
  return (
    '<div class="knock"><b>' +
    esc(h.name(p.other.islandId)) +
    ' 想来拜访</b>' +
    '<p>允许后，对方可查看岛屿布局、阅读和收藏所有公开书页。私藏留在本机。</p>' +
    group(
      btn('net:deny:' + p.other.islandId, '婉拒', 'alt'),
      btn('net:allow:' + p.other.islandId, '允许登岛'),
    ) +
    '</div>'
  )
}
function settingsPane(h: Harbor): Pane {
  return {
    title: '接待方式',
    back,
    body:
      '<div class="road-options">' +
      Object.entries(modes)
        .map(([k, v]) => btn('net:mode:' + k, v, h.mode === k ? 'chosen' : ''))
        .join('') +
      '</div>' +
      '<article><p>公开时，已核验的岛主可以转发你的签名名片。隐居后停止发出本岛名片，已发出的名片仍可能流传。主动开启的好友发现会继续到本次结束。封闭会停止寻找并断开所有连接。</p></article>' +
      toggle(
        'net:photos',
        '允许看图',
        '通过身份核验的玩家可在登岛前查看公开照片与配文。',
        item('camera'),
        h.photos,
      ) +
      row('port:profile', '预览名片', '公开称呼与简介的分享范围', item('scroll')) +
      row('port:safety', '内容防护', '查看过滤偏好与屏蔽名单', item('settings')) +
      row('guest', '预览公开书架', '登岛须逐次同意。', item('book')) +
      row('gallery', '预览公开照片', '不会通过名片发送照片。', item('island')) +
      hint(
        h.certified
          ? '受邀世界 · ' + esc(h.logbook.name(h.certified.name))
          : '练习岛仅用于测试，正式邀请请进入「受邀小世界」。',
      ),
  }
}
function pairPane(h: Harbor): Pane {
  const m = h.candidate
  if (m)
    return {
      title: '核对岛主身份',
      back,
      body:
        label(m.type === 'offer' ? '收到直连提议' : '收到直连应答') +
        '<p>对方岛屿 ' +
        short(m.islandId) +
        '</p>' +
        contact(m.key) +
        hint(
          h.chart.members.has(m.islandId)
            ? '身份指纹与已登记成员一致。'
            : '首次连接。请和朋友核对以上身份指纹，再登记为测试组成员。',
        ) +
        hint('直连会与对方交换本机候选网络地址。确认前请核实来源。') +
        group(
          btn('net:discard', '取消', 'alt'),
          btn('net:confirm', m.type === 'offer' ? '核对并应答' : '核对并连接'),
        ),
    }
  if (!h.pending) return chartPane(h)
  const answer = !!h.pending.other
  return {
    title: answer ? '交回应答' : '交付提议',
    back,
    body:
      (h.output
        ? '<p>' +
          (answer
            ? '把应答交回发起方，等对方导入。'
            : '把提议交给朋友。请对方在云港选择「接收文件」，核对后发回应答。') +
          '</p>' +
          exportCode(h.output, answer ? 'answer' : 'offer') +
          (answer ? '' : btn('net:import', '导入对方应答'))
        : hint('正在直连并核对双方身份…')) +
      hint('请保持游戏打开。连接文件含本地网络信息，只私下交给可信的人，三分钟内有效。') +
      btn('net:cancel', '取消连接', 'alt'),
  }
}
function peerPane(h: Harbor, id: string): Pane {
  const p = h.peers.get(id)
  const card = h.chart.cards.get(id)
  if (!p && !card) return chartPane(h)
  const online = p?.link.active
  if (p && h.shop.away.has(p.other.key))
    return {
      title: esc(h.name(id)),
      back,
      body:
        row('shop:home', '岛主暂离 · 桂婶看店', '可以凭桂婶的麦穗印领取面包。', item('bread')) +
        hint('岛主回来后再处理玉牌。请保持连接，或稍后重连。') +
        btn('net:disconnect:' + id, p.link.relayed ? '断开连接' : '断开直连', 'danger'),
    }
  const canVisit = p && p.link.features.includes('library') && p.link.features.includes('visit/1')
  return {
    title: esc(h.name(id)),
    back,
    body:
      (p?.request ? requestRow(h, p) : '') +
      hint(
        h.chart.conflicts.has(id)
          ? '同版本名片存在冲突，已暂停转发。'
          : card
            ? '公开名片 · 第 ' + card.rev + ' 版'
            : p?.link.relayed
              ? 'TURN 中转 · 未广播名片'
              : '私下直连 · 未广播名片',
      ) +
      row(
        'port:card:' + (p?.other.key ?? card!.owner),
        '岛屿详情 · 好友与收藏',
        '查看来源、收藏、送友书或屏蔽。',
        item('compass'),
      ) +
      (p?.link.features.includes('freight/1')
        ? row('trade:new:' + id, '开辟商路', '定价、发货与离岛代管', item('bag'))
        : '') +
      (p?.hosting
        ? row('net:deny:' + id, '结束接待', '对方目前可浏览你的岛与公开书架。', item('island'))
        : '') +
      (p?.hosting && p.link.features.includes('copy/1')
        ? row('net:assign:' + id, '托付书架副本', '指定一位读者，让朋友在你离岛后代为接待。', item('book'))
        : '') +
      (p && h.copies.available(p).length
        ? row('net:copies', '查看代管书架', '有岛主托朋友为你留了一份书。', item('scroll'))
        : '') +
      (canVisit
        ? p.visiting === 'granted'
          ? group(btn('net:enter:' + id, '登岛散步'), btn('net:books:' + id, '读公开书架', 'alt'))
          : p.visiting === 'waiting'
            ? btn('net:leave:' + id, '等待回应 · 取消申请', 'alt')
            : btn('net:request:' + id, '申请登岛')
        : online
          ? hint('对方未启用登岛与读书。')
          : hint('已发现 · 在线状态未知。可交换连接文件或使用有效的中继入口。') +
            h.relay.directory
              .routes(card!.owner, h.me.key)
              .map((e) =>
                btn(
                  'relay:pick:' + e.signature,
                  e.audience === 'public' ? '使用公开入口' : '使用私发入口',
                  'alt',
                ),
              )
              .join('')) +
      (p?.link.features.includes('postcard/1')
        ? row('net:list:' + id, '看公开明信片', '只请求目录与当前照片，无需登岛。', item('camera'))
        : !p && card?.services.includes('postcard/1')
          ? row('net:cache:' + id, '查看本机照片缓存', '仅展示上次同步的内容。', item('camera'))
          : '') +
      (p?.visiting === 'granted' ? btn('net:leave:' + id, '结束访问', 'alt') : '') +
      (p?.link.features.includes('jade/1')
        ? row('jade:issue:' + id, '给岛主留牌', '私下签发，先核对收牌人和承诺。', item('jade'))
        : '') +
      (p?.link.features.includes('chat/1')
        ? row(
            h.chats.dms.has(p.other.key) ? 'talk:dm:' + id : 'talk:invite:' + id,
            '在线私聊',
            '仅双方在线连接时可用。',
            item('mail'),
          )
        : '') +
      (p
        ? hint(
            (p.link.trace.path.recovering ? '网络中断 · 等待恢复' : esc(p.link.target)) +
              (h.finder.armed === id ? ' · 已开启自动重连' : '') +
              '<br>已发 ' +
              p.link.sent +
              ' 条 · 已收 ' +
              p.link.received +
              ' 条',
          )
        : '') +
      hint('身份指纹　' + short(p?.other.key ?? card!.owner)) +
      (p
        ? btn('net:disconnect:' + id, p.link.relayed ? '断开连接' : '断开直连', 'danger')
        : btn('net:chart', '回到航图', 'alt')),
  }
}
function photosPane(h: Harbor, id: string, cache?: Cache, selected = ''): Pane {
  const p = h.peers.get(id)
  const via = h.copies.via.get(id)
  const viewer = p?.viewer ?? via?.viewer
  cache = viewer?.cache ?? cache
  if (cache && cache.index.islandId !== id) cache = undefined
  const active = viewer?.selected || selected
  const items = cache && !cache.conflict ? cache.index.items : []
  const photo =
    items.find((t) => t[0] === active) ?? items.find((t) => t[0] === cache?.index.cover) ?? items[0]
  const file = photo && cache?.files[photo[0]]
  const key = cache?.index.owner
  if (key && h.logbook.blocked.has(key)) return chartPane(h)
  const mode = photo && key ? h.logbook.media(key, photo[0]) : 'review'
  const review = photo ? 'net:review:' + id + ':' + photo[0] + ':' : ''
  const controls =
    mode === 'hidden'
      ? hint('已隐藏此图，不会自动取图。') + btn(review + 'reset', '重新审核', 'alt')
      : mode === 'review'
        ? '<div class="guard-photo">' +
          item('camera') +
          '<b>图片待审核</b><small>核对后可自行选择查看。画面内容未知。</small></div>' +
          group(
            btn(review + 'hide', '隐藏此图', 'alt'),
            btn(review + 'peek', '仅本次查看', 'btn', !viewer?.waiting && (!!file || !!viewer)),
          )
        : file
          ? '<img class="fullphoto" alt="公开明信片" src="' +
            esc(file) +
            '">' +
            group(
              btn(review + 'hide', '隐藏此图', 'alt'),
              h.logbook.policy.level !== 'strict' && !h.logbook.kept.has(key + '/' + photo?.[0])
                ? btn(review + 'keep', '认可此图', 'alt')
                : '',
            )
          : hint(viewer ? '等待照片' : '本机没有缓存这张图')
  return {
    title: '风景 · ' + esc(h.name(id)),
    back: via || (!p && !h.chart.cards.has(id)) ? 'net:copies' : 'net:peer:' + id,
    wide: true,
    body:
      (via ? hint('由指定代管人提供 · 仅限已缓存的公开图片。') : '') +
      (viewer?.waiting ? hint('正在取图…') : '') +
      (viewer?.error ? hint(esc(viewer.error)) : '') +
      (photo
        ? '<h3 class="page-title">' +
          safeTitle(photo[2] || '未题名') +
          (cache?.index.cover === photo[0] ? ' · 封面' : '') +
          '</h3>' +
          controls +
          '<div class="prose">' +
          prose(photo[3], key) +
          '</div>' +
          '<div class="road-options">' +
          items
            .map(([hash], i) =>
              btn(
                'net:picture:' + id + ':' + hash,
                '第 ' + (i + 1) + ' 张',
                hash === photo[0] ? 'chosen' : '',
                !viewer?.waiting,
              ),
            )
            .join('') +
          '</div>'
        : viewer?.waiting
          ? ''
          : hint('没有可展示的照片。')) +
      (cache ? hint('上次同步　' + new Date(cache.at).toLocaleString('zh-CN')) : '') +
      group(
        viewer ? btn('net:list:' + id, '刷新目录', 'alt', !viewer.waiting) : '',
        cache ? btn('net:clear:' + id, '清理缓存', 'alt', !viewer?.waiting) : '',
      ),
  }
}

export function previewPhotos(photos: Photo[], current?: string): Pane {
  const list = photos.filter((p) => p.published)
  const photo = list.find((p) => p.id === current) ?? list.find((p) => p.cover) ?? list[0]
  return {
    title: '访客预览 · 风景画廊',
    wide: true,
    back: 'close',
    body:
      (photo
        ? '<h3 class="page-title">' +
          esc(photo.title || '未题名') +
          (photo.cover ? ' · 封面' : '') +
          '</h3>' +
          '<img class="fullphoto" alt="公开明信片" src="' +
          esc(photo.url) +
          '"><p class="prose">' +
          esc(photo.note) +
          '</p>' +
          '<div class="road-options">' +
          list
            .map((p, i) =>
              btn('preview:photos:' + p.id, '第 ' + (i + 1) + ' 张', photo === p ? 'chosen' : ''),
            )
            .join('') +
          '</div>'
        : hint('没有可展示的照片。')) + hint('仅预览公开照片。朋友看图还需要在云港开启看图权限。'),
  }
}
export function booksPane(
  h: Harbor,
  s: Island,
  ed: PublicView,
  op: string,
  arg: string,
  inScene: boolean,
  p?: Peer,
): Pane {
  const id = p?.other.islandId ?? s.id
  const route = p ? 'net:' : 'preview:'
  const page = ed.books.find((b) => b[0] === arg)
  const ref = ed.recommendations.find((b) => b[0] === arg)
  const home = route + 'books:' + id
  const jade = p?.link.features.includes('jade/1')
  if (op === 'article' && page) {
    const saved = s.notes.some((n) => n.source?.owner === p?.other.key && n.source?.article === arg)
    return {
      title: '公开书页',
      back: home + ':' + page[1],
      body:
        '<h3 class="page-title">' +
        safeTitle(page[2]) +
        '</h3>' +
        hint('作者 · ' + safeTitle(ed.name) + ' 岛主') +
        '<div class="prose">' +
        prose(page[3], p?.other.key) +
        '</div>' +
        (!p
          ? hint('访客可免费阅读并自行收藏。')
          : (saved
              ? hint('已收藏在本岛')
              : '<label class="field">收藏到<select id="collection">' +
                s.lofts.map((l) => '<option value="' + l.id + '">' + esc(l.name) + '</option>').join('') +
                '</select></label>' +
                btn('net:collect:' + id + ':' + arg, '收藏到我的藏书楼')) +
            hint('阅读和收藏免费，收藏默认仅自己可见。') +
            (jade ? row('jade:issue:' + id, '给本楼岛主留牌', safeTitle(ed.name), item('jade')) : '')),
    }
  }
  if (op === 'reference' && ref) {
    const known = h.chart.members.get(ref[2])?.key === ref[3]
    const source = known ? h.peers.get(ref[2])?.edition : undefined
    const original = source?.books.find((b) => b[0] === ref[4])
    const clipped = h.logbook.references.some(
      (r) => r.key === ref[3] && r.islandId === ref[2] && r.article === ref[4],
    )
    return {
      title: '书楼推荐',
      back: home + ':' + ref[1],
      body:
        '<div class="prose">' +
        prose(ref[5] || '岛主推荐你读一读这页书。', p?.other.key) +
        '</div>' +
        hint(
          '推荐者 · ' +
            safeTitle(ed.name) +
            ' 岛主<br>原作者 · ' +
            (known ? esc(h.name(ref[2])) : short(ref[3])),
        ) +
        (!p
          ? hint('只展示出处和公开推荐语。原文需另行向原作者申请阅读。')
          : original
            ? row(
                'net:article:' + ref[2] + ':' + ref[4],
                safeTitle(original[2]),
                '阅读作者当前公开的版本',
                item('book'),
              )
            : source
              ? hint('原作者已撤回这篇作品。')
              : known && (h.chart.cards.has(ref[2]) || h.peers.has(ref[2]))
                ? btn('net:peer:' + ref[2], '拜访原作者')
                : h.logbook.blocked.has(ref[3])
                  ? hint('已屏蔽原作者。')
                  : h.logbook.pins.get(ref[3])?.islandId === ref[2]
                    ? btn('atlas:locate:' + ref[3], '在云海图核对出处')
                    : hint('尚未发现来源岛屿，需先核对作者并获得登岛许可。') +
                      (p.link.features.includes('source/1')
                        ? btn('net:source:' + id + ':' + arg, '向本楼寻访出处', 'alt')
                        : '')) +
        (p && !h.logbook.blocked.has(ref[3]) && ref[3] !== h.me.key && !original && !source
          ? clipped
            ? hint('已夹入云港的出处簿。')
            : btn('net:clip:' + id + ':' + arg, '夹入出处簿', 'alt')
          : ''),
    }
  }
  const loft = ed.lofts.find((l) => l[0] === arg)?.[0] ?? 'home'
  const list =
    ed.books
      .filter((b) => b[1] === loft)
      .map((b) => row(route + 'article:' + id + ':' + b[0], safeTitle(b[2]), '岛主手记', item('scroll')))
      .join('') +
    ed.recommendations
      .filter((r) => r[1] === loft)
      .map((r) =>
        row(route + 'reference:' + id + ':' + r[0], '岛主推荐', safeTitle(r[5] || '查看出处'), item('book')),
      )
      .join('')
  return {
    title: safeTitle(ed.name) + ' · 藏书楼',
    back: inScene ? 'close' : 'net:peer:' + id,
    body:
      '<div class="road-options">' +
      ed.lofts.map((l) => btn(home + ':' + l[0], safeTitle(l[1]), l[0] === loft ? 'chosen' : '')).join('') +
      '</div>' +
      (list || hint('这里还没有公开的书页。')) +
      hint(p ? '只读 · 公开书架第 ' + p.edition!.seq + ' 版' : '本地预览 · 仅显示访客可读的内容') +
      (jade ? row('jade:issue:' + id, '自愿给岛主留牌', safeTitle(ed.name), item('jade')) : ''),
  }
}
function copiesPane(h: Harbor): Pane {
  const copies = h.copies
  const name = (key: string) => {
    const m = [...h.chart.members.values()].find((m) => m.key === key)
    return m ? esc(h.name(m.islandId)) : short(key)
  }
  const empty = hint('暂无')
  const readers = [...h.peers.values()]
    .flatMap((p) =>
      copies.available(p).map((l) => {
        const active = copies.reading.has(l.signature)
        return row(
          'net:' + (active ? 'edition' : 'fetch') + ':' + p.other.islandId + ':' + l.signature,
          esc(h.name(l.islandId)) +
            ' · ' +
            (active ? '打开副本' : copies.pending.has(l.keeper) ? '正在读取…' : '申请读取'),
          name(l.keeper) + ' 代管 · ' + new Date(l.at).toLocaleString('zh-CN'),
          item('book'),
        )
      }),
    )
    .join('')
  const pictures = [...copies.incoming.values()]
    .filter((l) => l.album && current(l) && !h.logbook.blocked.has(l.owner))
    .map((l) => {
      const keeper = [...h.peers.values()].find(
        (p) => p.other.key === l.keeper && p.link.features.includes('gallery/1'),
      )
      const owner = h.peers.get(l.islandId)
      const action = owner
        ? 'net:list:' + l.islandId
        : keeper
          ? 'net:archive:' + keeper.other.islandId + ':' + l.signature
          : 'net:cache:' + l.islandId
      return row(
        action,
        name(l.owner) + ' · 明信片',
        owner ? '向原岛主取图' : keeper ? '通过 ' + name(l.keeper) + ' 取图' : '离线 · 查看已缓存的照片',
        item('camera'),
      )
    })
    .join('')
  return {
    title: '书架代管',
    back,
    body:
      label('留给我的书架') +
      (readers || hint('需要连接代管人，且已核对原岛主的成员凭证。')) +
      pictures +
      label('我委托的副本') +
      ([...copies.issued.values()]
        .filter((l) => current(l))
        .map((l) =>
          row(
            'net:revoke:' + l.keeper,
            name(l.keeper) + ' 代管',
            '读者 · ' +
              name(l.reader) +
              (l.album ? ' · 含公开图片' : '') +
              (l.tourUntil ? ' · 漫游至 ' + new Date(l.tourUntil).toLocaleString('zh-CN') : '') +
              '　点此撤销授权',
            item('scroll'),
          ),
        )
        .join('') || empty) +
      label('我代管的副本') +
      ([...copies.held.values()]
        .filter((c) => c.view && current(c.lease))
        .map(
          (c) =>
            '<p>' +
            safeTitle(c.view!.name) +
            ' · 仅供 ' +
            name(c.lease.reader) +
            (c.lease.tourUntil ? ' 漫游至 ' + new Date(c.lease.tourUntil).toLocaleString('zh-CN') : ' 阅读') +
            '</p>' +
            (c.lease.album
              ? hint('已获准代管本版公开照片。请在原岛主在线时逐张查看要代管的照片，最多缓存 6 张。')
              : ''),
        )
        .join('') || empty) +
      hint('先允许朋友登岛，再从朋友详情指定另一位已登记的读者。代管人不获得签署或操作库存的权限。'),
  }
}
export function portPane(
  h: Harbor,
  s: Island,
  view: string,
  inScene: boolean,
  credential: string,
  offline?: Cache,
): Pane {
  const [, op, id, arg] = view.split(':')
  const p = h.peers.get(id)
  switch (op) {
    case 'copies':
      return copiesPane(h)
    case 'assign': {
      if (!p?.hosting) return copiesPane(h)
      const others = [...h.chart.members.values()].filter(
        (m) => m.key !== p.other.key && m.key !== h.me.key && !h.logbook.blocked.has(m.key),
      )
      const issued = h.copies.issued.get(p.other.key)
      if (issued && current(issued)) return copiesPane(h)
      return {
        title: '指定副本读者',
        back: 'net:peer:' + id,
        body:
          '<p>' +
          esc(h.name(id)) +
          ' 会保存当前公开布局与书架，供指定读者在你离线时查阅。更新书架会撤销这次授权，离线方重新同步后生效。</p>' +
          (others.length
            ? '<label class="field">读者<select id="reader">' +
              others
                .map(
                  (m) =>
                    '<option value="' +
                    m.islandId +
                    '">' +
                    esc(h.name(m.islandId)) +
                    ' · ' +
                    short(m.key) +
                    '</option>',
                )
                .join('') +
              '</select></label>' +
              (p.link.features.includes('tour/1')
                ? '<label class="field" for="lease-tour">允许读者<select id="lease-tour"><option value="0">仅看书架 · 至撤销</option><option value="1">离岛漫游 · 1 小时</option><option value="8">离岛漫游 · 8 小时</option><option value="24">离岛漫游 · 24 小时</option><option value="72">离岛漫游 · 3 天</option></select></label>' +
                  hint('漫游仅能查看签署时的公开布局和书页。到期整份副本失效。代管人无权代收货、签牌或改建。')
                : '') +
              (h.photos && p.link.features.includes('gallery/1')
                ? '<label class="check"><input type="checkbox" id="lease-photos">同时托付本版公开照片</label>' +
                  hint(
                    '仅提供代管人已看过且仍在缓存中的照片，最多 6 张。更新公开相册或关闭看图将撤销整份附图授权。',
                  )
                : '') +
              btn('net:grant:' + id, '确认托付')
            : hint('请先登记第三位成员的凭证。')),
      }
    }
    case 'edition': {
      const r = h.copies.reading.get(arg)
      if (!p || !r || r.lease.keeper !== p.other.key || !current(r.lease)) return copiesPane(h)
      return {
        title: safeTitle(r.view.name) + ' · 副本',
        back: inScene ? 'close' : 'net:copies',
        body:
          hint('岛主签名 · 只读 · ' + new Date(r.lease.at).toLocaleString('zh-CN')) +
          (r.lease.tourUntil
            ? hint('代管接待至 ' + new Date(r.lease.tourUntil).toLocaleString('zh-CN')) +
              (inScene ? btn('close', '回到副本') : btn('net:tour:' + id + ':' + arg, '漫游离线岛屿'))
            : '') +
          r.view.lofts
            .map(
              ([loft, name]) =>
                label(safeTitle(name)) +
                (r.view.books
                  .filter((b) => b[1] === loft)
                  .map(
                    (b) =>
                      '<details class="copied"><summary>' +
                      safeTitle(b[2]) +
                      '</summary><div class="prose">' +
                      prose(b[3], r.view.owner) +
                      '</div>' +
                      (s.notes.some((n) => n.source?.owner === r.view.owner && n.source.article === b[0])
                        ? hint('已收藏')
                        : btn('net:saveCopy:' + id + ':' + arg + ':' + b[0], '收藏到家园阁', 'alt')) +
                      '</details>',
                  )
                  .join('') || hint('这里还没有公开的书页。')),
            )
            .join('') +
          row('port:write:' + r.view.owner, '给原岛主留言', '代管人不会看到正文', item('mail')) +
          (!inScene && h.chart.cards.get(r.view.islandId)?.services.includes('jade/1')
            ? row(
                'jade:issue:' + r.view.islandId,
                '给原岛主留牌',
                '保存在本机，连上原岛主后送达。',
                item('jade'),
              )
            : ''),
      }
    }
    case 'settings':
      return settingsPane(h)
    case 'metrics':
      return diagnostics(h)
    case 'members':
      return {
        title: h.certified ? '已见证成员' : '测试组成员',
        back,
        body:
          label('本机身份指纹') +
          contact(h.me.key) +
          hint(
            '世界 ' +
              worldId +
              ' · 已核对 ' +
              [...h.chart.members.values()].filter((m) => m.key !== h.me.key && !h.logbook.blocked.has(m.key))
                .length +
              ' 位岛主',
          ) +
          (h.certified
            ? row('world:home', '邀请关系', '回练习岛合并新的见证记录', item('island'))
            : group(btn('net:credential', '导出凭证', 'alt'), btn('net:register', '补充凭证')) +
              hint('仅手动登记已核实身份的测试成员。名片缺少归属凭证时不会展示或转发。')) +
          [...h.chart.members.values()]
            .filter((m) => m.key !== h.me.key && !h.logbook.blocked.has(m.key))
            .map((m) => '<p>' + esc(h.name(m.islandId)) + ' · ' + short(m.key) + '</p>')
            .join(''),
      }
    case 'credential':
      return {
        title: '本机成员凭证',
        back: 'net:members',
        body:
          exportCode(credential, 'member') + hint('仅含测试世界、岛屿编号、身份指纹和签名。不会导出私钥。'),
      }
    case 'register':
      return {
        title: '登记凭证',
        back: 'net:members',
        body: form('由本人核实过的成员凭证') + btn('net:enroll', '我已核实来源，登记成员'),
      }
    case 'pair':
      return pairPane(h)
    case 'import':
      return {
        title: '接收连接文件',
        back: h.pending ? 'net:pair' : back,
        body:
          form(h.pending ? '导入朋友返回的应答' : '导入朋友的直连提议') +
          btn('net:inspect', '核对文件') +
          hint('请勿导入陌生人发来的文件。此处仅接受本次直连信息。'),
      }
    case 'peer':
      return peerPane(h, id)
    case 'pictures':
      return photosPane(h, id, p ? p.viewer.cache : offline?.index.islandId === id ? offline : undefined, arg)
    case 'books':
    case 'article':
    case 'reference':
      return p?.edition ? booksPane(h, s, p.edition, op, arg, inScene, p) : peerPane(h, id)
    default:
      return chartPane(h)
  }
}
