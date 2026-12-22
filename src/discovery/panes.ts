import type { Harbor } from '../net/harbor'
import type { Pane } from '../panels'
import { button as btn, esc, group, hint, item, row } from '../ui'
import { defaults, localURL } from './transport'
import { createCode } from './wire'
import { readTurn } from '../net/turn'

const back = 'find:home'
const tag = (key: string) => esc(key.slice(0, 8) + '…' + key.slice(-4))
const title = (label: string) => '<h3 class="subtitle">' + label + '</h3>'
const chart = () => row('net:chart', '返回航图', '拜访、聊天、手动连接与接待设置', item('compass'))
const friends = (h: Harbor) =>
  [...h.chart.members.values()].filter((m) => m.key !== h.me.key && !h.logbook.blocked.has(m.key))

const localTurnDemo = () => !!localURL() && new URLSearchParams(location.search).get('turn') === '1'
const relayName = (mode?: string) => (mode === 'turn-only' ? '仅用 TURN 中转' : '直连优先，可用 TURN 中转')
export const networkPicker = `<div class="connection-choice">
<label class="field">游戏数据传输
<select id="find-turn-mode" autocomplete="off">
<option value="off" selected>仅尝试直连</option>
<option value="turn">直连优先，允许 TURN 中转</option>
<option value="turn-only">仅用 TURN 中转</option>
</select></label>
<div class="turn-config">
<label class="field">TURN 临时配置
<input id="find-turn-profile" type="password" autocomplete="new-password" spellcheck="false" maxlength="2048" placeholder="粘贴服务方提供的整行 JSON"></label>
<small>双方各自启用。服务方可见 IP、在线时间和流量。游戏数据经加密，配置不写入存档。</small>
<small>可整段粘贴 rstream 免费配置。只用 UDP，签发后 1 小时失效。</small>
<small class="turn-auto">直连优先也会申请中转地址，并与对方交换候选网络地址。</small>
</div>`
function setup(h: Harbor, op: string): Pane {
  const members = friends(h)
  const paired = op === 'friends'
  const join = op === 'join'
  return {
    title: paired ? '寻找老朋友' : join ? '使用邀请码' : '邀请新朋友',
    back: 'find:public',
    body:
      (paired
        ? hint('双方勾选彼此，最多同时找 8 位朋友。') +
          members
            .map(
              (m) => `<label class="check relay-option">
        <input type="checkbox" name="find-member" value="${m.islandId}" ${members.length === 1 ? 'checked' : ''}>
        <span>${esc(h.name(m.islandId))}<small>${tag(m.key)}</small></span></label>`,
            )
            .join('')
        : join
          ? '<label class="field">朋友发来的邀请码<textarea id="find-code" autocomplete="off" spellcheck="false" maxlength="80" placeholder="粘贴 43 位邀请码"></textarea></label>'
          : hint('生成邀请码后，私下发给一位朋友。对方填一次即可，无需交回应答。')) +
      `<label class="field">公共中继 · 双方至少选一个相同节点
      <textarea id="find-urls" spellcheck="false" autocomplete="off" maxlength="905">${defaults.join('\n')}</textarea></label>` +
      networkPicker +
      '<label class="check relay-option"><input id="find-stun" type="checkbox"><span>尝试跨网络直连<small>双方都勾选并同意连接后，才用 Cloudflare STUN 查询公网地址。服务方和对方可能看到你的 IP。</small></span></label></div>' +
      '<label class="check relay-option"><input id="find-reconnect" type="checkbox" autocomplete="off"><span>本次断线自动重连<small>双方都选且均使用 v0.5.1 以上版本才生效。配对后停止寻找，断线时用原节点重连同一位朋友。授权限本次寻找的 10 分钟，凭据到期即失效。重新登岛仍需同意。</small></span></label>' +
      hint(
        '开始后，中继可见你的 IP、临时标识、主题和在线时间，可能留存记录。连接信息会加密，存档留在本机。',
      ) +
      btn('find:start:' + op, paired ? '联网寻找' : join ? '联网加入' : '联网生成邀请码') +
      hint('寻找最长 10 分钟。公共节点只帮忙建立连接。'),
  }
}
function publicPane(h: Harbor): Pane {
  const known = friends(h)
  return {
    title: '公共中继',
    back,
    body:
      hint('公共节点帮你们互相发现、传递连接请求。选好节点并点击联网后才会连接。') +
      (known.length
        ? row('find:friends', '寻找老朋友', '已登记的朋友互选即可，不用发码。', item('compass'))
        : '') +
      row('find:new', '邀请新朋友', '生成临时邀请码，私下发给朋友。', item('mail')) +
      row('find:join', '使用邀请码', '输入对方发来的码，等待确认。', item('scroll')) +
      hint('两人需在同一世界。练习岛可首次配对，受邀世界只认已见证成员。'),
  }
}
function connected(h: Harbor) {
  const list = [...h.peers.values()].sort((a, b) => Number(b.request) - Number(a.request))
  return (
    list
      .map((p) => {
        const id = p.other.islandId
        return row(
          'net:peer:' + id,
          (p.link.trace.path.recovering
            ? '网络中断 · 等待恢复'
            : p.request
              ? '有人申请登岛'
              : p.link.relayed
                ? '已连接 · TURN 中转'
                : '已直连') +
            ' · ' +
            esc(h.name(id)),
          p.request
            ? '点击处理这次登岛请求。'
            : p.visiting === 'granted'
              ? '已获准登岛，点击进入。'
              : '查看好友，申请登岛或结束连接。',
          item('island'),
        )
      })
      .join('') +
    (list.length ? row('talk:home', '在线聊天', '邀请已连接的朋友私聊或群聊。', item('mail')) : '')
  )
}
function live(h: Harbor) {
  const f = h.finder
  const r = f.room!
  const c = f.current
  if (f.redialing)
    return (
      title('正在自动重连') +
      hint('仅联系刚才的朋友，最长等待 75 秒。新的连接需要重新核验身份。') +
      (f.info ? hint(esc(f.info)) : '') +
      btn('find:stop', '停止重连', 'alt')
    )
  const local = r.scope === 'local'
  const caption = r.passage
    ? '朋友牵线'
    : local
      ? '本机发现'
      : r.scope === 'friends'
        ? '寻找老朋友'
        : '邀请配对'
  const peers = [...r.peers.values()].filter((p) => !h.peers.has(p.islandId) && h.compatible(p) && !r.passage)
  const busy = h.relay.contact.current || h.pending || h.candidate
  const status = r.nodes
    .map((n) => (local ? '本机服务' : esc(new URL(n.url).host)) + ' · ' + n.status)
    .join('<br>')
  const until = new Date(r.until * 1000).toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const prompt = c
    ? '<div class="knock"><b>' +
      esc(h.name(c.peer.islandId)) +
      ' · ' +
      tag(c.peer.key) +
      '</b>' +
      (f.incoming
        ? (c.turn
            ? '<p>' + relayName(c.turn.mode) + '。请先核对标记。服务方可见 IP 和流量，登岛仍需另行允许。</p>'
            : '<p>申请与你直连。请先核对对方标记。同意后会交换网络地址，登岛仍需另行允许。</p>') +
          group(btn('find:no:' + c.call, '婉拒', 'alt'), btn('find:yes:' + c.call, '同意连接'))
        : '<p>' + esc(f.info) + '</p>' + btn('find:cancel:' + c.call, '取消申请', 'alt')) +
      '</div>'
    : ''
  const listing =
    !c && !busy && r.connected
      ? peers
          .map((p) =>
            row(
              'find:ask:' + p.pub,
              (r.turn ? '申请连接 · ' : '申请直连 · ') + esc(h.name(p.islandId)),
              (h.chart.members.has(p.islandId) ? '已登记 · ' : '首次联系 · ') + tag(p.key),
              item('island'),
            ),
          )
          .join('')
      : ''
  return (
    prompt +
    (h.introductions.invite && f.canIntroduce
      ? row('port:intro', '有人请朋友牵线', '先核对身份。婉拒后仍可继续寻找。', item('mail'))
      : '') +
    (r.passage
      ? hint(
          '由 ' +
            esc(h.name(r.passage.via.other.islandId)) +
            ' 牵线 · ' +
            (c ? '正在交换加密连接信息' : '等待对方确认，最长两分钟。'),
        )
      : '') +
    connected(h) +
    (!c && f.info ? hint(esc(f.info)) : '') +
    title(caption + '　<span class="find-mark">我的标记 ' + tag(h.me.key) + '</span>') +
    listing +
    (!c && listing
      ? hint(
          r.turn?.mode === 'turn-only'
            ? '核对标记再申请。对方同意后，双方只交换中转地址。'
            : '核对标记再申请。对方同意后，双方会交换网络地址。',
        )
      : '') +
    (!c && busy ? hint('请先到航图处理正在进行的连接。') : '') +
    (!c && !busy && !listing && !h.peers.size && r.connected
      ? hint(
          local
            ? '等待朋友… 在另一个浏览器打开同一网址，也点「' +
                (r.turn ? '本机 TURN 联测' : '本机找朋友') +
                '」。'
            : r.code
              ? '等待持有邀请码的朋友加入。'
              : r.scope === 'invite'
                ? '等待邀请人上线，请确认对方仍在寻找并使用相同的节点。'
                : '等待朋友… 请确认你们已互选并使用相同的节点。',
        )
      : '') +
    (r.code && !c
      ? '<label class="field">本次邀请码<textarea class="outgoing" id="outgoing" readonly spellcheck="false">' +
        esc(r.code) +
        '</textarea></label>' +
        btn('net:copy', '复制邀请码') +
        hint('仅私下发给一人，连接成功或停止寻找后失效。')
      : '') +
    (status ? hint(status) : '') +
    (r.turn ? hint(relayName(r.turn.mode)) : '') +
    (r.stun ? hint('已选跨网尝试，仅双方都勾选时才会探测公网地址。') : '') +
    (!r.connected
      ? hint(
          local
            ? '若连接失败，请确认使用本项目的本机预览地址。'
            : '如节点不可用，停止寻找后可改填其他 wss:// 地址。',
        )
      : '') +
    btn('find:stop', '停止寻找', 'alt') +
    hint('最晚 ' + until + ' 自动停止。停止寻找会取消待处理申请，已建立的连接会保留。')
  )
}
export function findPane(h: Harbor, screen: string): Pane {
  const f = h.finder
  const op = screen.split(':')[1]
  if (h.mode === 'closed')
    return {
      title: '自动发现好友',
      back: 'net:chart',
      body: row('net:settings', '云港已封闭', '切换为隐居或公开后再寻找朋友。', item('settings')),
    }
  if (!f.room && op === 'public') return publicPane(h)
  if (!f.room && ['friends', 'new', 'join'].includes(op)) return setup(h, op)
  return {
    title: '自动发现好友',
    back: 'dock',
    body:
      (f.room
        ? live(h)
        : connected(h) +
          (f.armed
            ? hint('已为本次连接启用自动重连。重新寻找其他朋友会结束本次重连授权。') +
              btn('find:disable', '关闭自动重连', 'alt')
            : '') +
          (f.info ? hint(esc(f.info)) : '') +
          (localTurnDemo()
            ? row(
                'find:demo',
                '本机 TURN 联测',
                '双方都点此项。仅通过本机中转，不连接公共节点。',
                item('compass'),
              )
            : '') +
          (localURL()
            ? row(
                'find:local',
                '本机找朋友',
                localTurnDemo()
                  ? '普通直连对照。两边都选此项时不使用 TURN。'
                  : '用两个浏览器打开相同网址，双方都点这里。',
                item('island'),
              )
            : '') +
          row('find:public', '公共中继', '跨设备找朋友，可选直连或 TURN 中转。', item('mail')) +
          hint(
            localURL()
              ? '本机寻找只在当前网址交换身份标记。用 Chrome 和 Edge 各开一次，或用普通窗口和无痕窗口。'
              : '本机双开需要从本地预览网址进入。离线文件也可以选择公共中继或手动连接。',
          )) + chart(),
  }
}
export async function findAction(h: Harbor, screen: string) {
  const [, op, arg] = screen.split(':')
  const f = h.finder
  switch (op) {
    case 'demo': {
      if (!localTurnDemo()) throw new Error('请在本机 TURN 联测页使用此功能。')
      const res = await fetch('/__skyorigin/turn', {
        method: 'POST',
        credentials: 'omit',
        cache: 'no-store',
        redirect: 'error',
        headers: { 'X-SkyOrigin': 'local-turn' },
      })
      if (!res.ok) throw new Error('本机 TURN 测试服务未启动。')
      const turn = readTurn(await res.text(), 'turn-only')
      if (!turn.server.urls.every((u) => u.startsWith('turn:127.0.0.1:')))
        throw new Error('本机联测只允许回环地址。')
      await f.start('local', { turn })
      break
    }
    case 'local':
      await f.start('local')
      break
    case 'start': {
      const urls = document.querySelector<HTMLTextAreaElement>('#find-urls')!.value
      const mode = document.querySelector<HTMLSelectElement>('#find-turn-mode')!.value
      const profile = document.querySelector<HTMLInputElement>('#find-turn-profile')!
      const turn = mode === 'off' ? undefined : readTurn(profile.value, mode)
      const stun = !turn && document.querySelector<HTMLInputElement>('#find-stun')!.checked
      const ids = [...document.querySelectorAll<HTMLInputElement>('input[name="find-member"]:checked')].map(
        (t) => t.value,
      )
      const code =
        arg === 'new' ? createCode() : document.querySelector<HTMLTextAreaElement>('#find-code')?.value
      await f.start(arg === 'friends' ? 'friends' : 'invite', {
        urls,
        stun,
        turn,
        ids,
        code,
        creator: arg === 'new',
        reconnect: document.querySelector<HTMLInputElement>('#find-reconnect')!.checked,
      })
      break
    }
    case 'ask':
      f.request(arg)
      break
    case 'yes':
    case 'no':
      f.decide(op === 'yes', arg)
      break
    case 'cancel':
      if (f.current?.call === arg) f.cancel()
      break
    case 'disable':
      if (f.armed) {
        f.stop()
        f.info = '已关闭自动重连。'
      }
      break
    case 'stop':
      f.info = f.redialing ? '已停止重连。' : '已停止寻找。'
      f.stop()
      break
    default:
      return f.room ? back : screen
  }
  return back
}
