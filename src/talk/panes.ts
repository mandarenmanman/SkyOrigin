import { title as safeTitle, prose } from '../port/reading'
import type { Harbor } from '../net/harbor'
import { button as btn, esc, item, group, hint, row } from '../ui'
import type { Pane } from '../panels'
import { member, type Circle } from './chats'
import type { Letter } from './message'
const home = 'talk:home'
const short = (key: string) => esc(key.slice(0, 7)) + '…'
function name(h: Harbor, key: string) {
  if (key === h.me.key) return '我'
  const m = [...h.chart.members.values()].find((m) => m.key === key)
  return m ? esc(h.name(m.islandId)) : short(key)
}
function homePane(h: Harbor): Pane {
  const c = h.chats
  return {
    title: '云港 · 在线聊天',
    back: 'net:chart',
    body:
      [...c.inbox]
        .map(
          ([id, { m }]) =>
            '<div class="knock"><b>' +
            name(h, m.from) +
            '</b><p>' +
            (m.type === 'chat/1'
              ? '想和你私聊。'
              : '邀请你加入「' + safeTitle(String(m.body)) + '」。接受后群友将看到你的身份指纹。') +
            '</p>' +
            group(btn('talk:decline:' + id, '婉拒', 'alt'), btn('talk:accept:' + id, '接受')) +
            '</div>',
        )
        .join('') +
      '<h3 class="subtitle">直连朋友</h3>' +
      ([...h.peers.values()]
        .filter((p) => p.link.features.includes('chat/1'))
        .map((p) => {
          const active = c.dms.has(p.other.key)
          return row(
            'talk:' + (active ? 'dm:' : 'invite:') + p.other.islandId,
            name(h, p.other.key),
            active
              ? c.unread.has(p.other.key)
                ? '有新消息'
                : '继续私聊'
              : c.invited(p)
                ? '已邀请，等待回应'
                : '发起私聊邀请',
            item('mail'),
          )
        })
        .join('') || hint('直连支持私聊的好友后即可发出邀请。')) +
      '<h3 class="subtitle">我的群聊</h3>' +
      [...c.groups.values()]
        .filter((g) => !g.end && (c.active(g) || g.conflict))
        .map((g) =>
          row(
            'talk:room:' + g.state.room,
            safeTitle(g.state.body[0]),
            g.conflict
              ? '名单冲突，暂时停用'
              : (c.unread.has(g.state.room) ? '有新消息 · ' : '') + c.neighbors(g).length + ' 位群友已直连',
            item('people'),
          ),
        )
        .join('') +
      btn('talk:new', '创建群聊', 'alt') +
      hint('聊天不占邀请名额。私聊断开即结束，群聊只保留名单和管理记录，不补发过去的正文。'),
  }
}
function lines(h: Harbor, items: Letter[]) {
  return (
    '<div class="talk-lines" role="log" aria-live="polite">' +
    (items
      .map(
        (m) =>
          '<div class="bubble' +
          (m.from === h.me.key ? ' own' : '') +
          '"><small>' +
          name(h, m.from) +
          '</small><div class="prose">' +
          prose(typeof m.body === 'string' ? m.body : String(m.body[1]), m.from) +
          '</div></div>',
      )
      .join('') || hint('可以聊聊今天的收成。')) +
    '</div>'
  )
}
function compose(action: string, enabled: boolean) {
  return (
    '<div class="compose"><textarea id="message" aria-label="消息正文" rows="2" maxlength="4096" placeholder="写点什么…"></textarea>' +
    btn(action, '发送', 'btn', enabled) +
    '</div>'
  )
}
function groupPane(h: Harbor, g: Circle): Pane {
  const c = h.chats,
    room = g.state.room
  const ready = c.neighbors(g)
  c.unread.delete(room)
  return {
    title: safeTitle(g.state.body[0]),
    back: home,
    body:
      hint(
        g.conflict
          ? '同一版本出现不同名单，暂停收发。'
          : ready.length
            ? '已同步 ' + ready.length + ' 位直连群友 · 群友可转发正文'
            : '等待有共同名单的群友直连',
      ) +
      lines(h, c.texts.get(room) ?? []) +
      compose('talk:speak:' + room, !!ready.length) +
      row('talk:manage:' + room, '成员与群设置', '名单第 ' + g.state.rev + ' 版', item('people')),
  }
}
function manage(h: Harbor, g: Circle): Pane {
  const c = h.chats,
    room = g.state.room,
    host = g.state.from === h.me.key
  const add = [...h.peers.values()].filter(
    (p) => p.link.features.includes('group/1') && !member(g, p.other.key),
  )
  return {
    title: '群聊设置',
    back: 'talk:room:' + room,
    body:
      (host ? row('talk:rename:' + room, '修改群名', safeTitle(g.state.body[0]), item('scroll')) : '') +
      '<h3 class="subtitle">当前成员</h3>' +
      g.state.body[1]
        .filter(([k]) => member(g, k))
        .map(([k]) => {
          const info =
            k === g.state.from ? '群主' : c.neighbors(g).some((p) => p.other.key === k) ? '已同步' : '群友'
          return host && k !== h.me.key
            ? row('talk:remove:' + room + ':' + k, name(h, k), info + ' · 移出群聊', item('people'))
            : '<p>' + name(h, k) + '　<small>' + info + '</small></p>'
        })
        .join('') +
      (host
        ? '<h3 class="subtitle">邀请朋友</h3>' +
          (add
            .map((p) =>
              row(
                'talk:add:' + room + ':' + p.other.islandId,
                name(h, p.other.key),
                c.invited(p, room) ? '等待回应' : '邀请入群',
                item('mail'),
              ),
            )
            .join('') || hint('需要先直连一位尚未入群的朋友。'))
        : '') +
      btn('talk:' + (host ? 'end' : 'leave') + ':' + room, host ? '解散群聊' : '退出群聊', 'danger'),
  }
}

export function talkPane(h: Harbor, screen: string): Pane {
  const [, op, id, arg] = screen.split(':')
  const p = h.peers.get(id),
    c = h.chats,
    g = c.groups.get(id)
  if (op === 'new' || op === 'rename') {
    return {
      title: op === 'new' ? '创建群聊' : '修改群名',
      back: g ? 'talk:manage:' + id : home,
      body:
        '<label class="field">群名<input id="roomName" maxlength="32" value="' +
        esc(g?.state.body[0] ?? '茶香饭友会') +
        '"></label>' +
        btn(g ? 'talk:change:' + id : 'talk:create', g ? '确认修改' : '创建并邀请'),
    }
  }
  if (op === 'dm' && p) {
    const dm = c.dms.get(p.other.key)
    if (dm) {
      c.unread.delete(p.other.key)
      return {
        title: '私聊 · ' + name(h, p.other.key),
        back: home,
        body:
          hint('仅本次直连有效。断线或结束后本机清除正文。') +
          lines(h, dm.lines) +
          compose('talk:send:' + id, true) +
          btn('talk:bye:' + id, '结束私聊', 'alt'),
      }
    }
  }
  if (g && !g.end && (c.active(g) || g.conflict)) {
    if (op === 'room') return groupPane(h, g)
    if (op === 'manage') return manage(h, g)
    if (op === 'end' || op === 'leave' || op === 'remove')
      return {
        title: '确认群操作',
        back: 'talk:manage:' + id,
        body:
          '<p>' +
          (op === 'remove'
            ? '将 ' + name(h, arg) + ' 移出此群？'
            : op === 'leave'
              ? '退出后需要重新受邀。'
              : '解散后此群无法恢复。') +
          '</p>' +
          hint('离线成员收到记录后生效。') +
          btn('talk:do:' + id + ':' + op + (arg ? ':' + arg : ''), '确认', 'danger'),
      }
  }
  return homePane(h)
}
export async function talkAction(h: Harbor, view: string) {
  const [, op, id, arg, k] = view.split(':')
  const p = h.peers.get(id),
    c = h.chats
  const text = (id: string) => document.querySelector<HTMLInputElement>('#' + id)?.value.trim() ?? ''
  switch (op) {
    case 'invite':
      if (p) await c.invite(p)
      return home
    case 'accept':
    case 'decline': {
      const i = c.inbox.get(id)
      await c.respond(id, op === 'accept')
      return op === 'accept' && i?.m.type === 'chat/1' ? 'talk:dm:' + i.peer.other.islandId : home
    }
    case 'send':
    case 'bye':
      if (!p) return home
      await c.dm(p.other.key, op === 'bye' ? '' : text('message'), op === 'bye')
      return op === 'bye' ? home : 'talk:dm:' + id
    case 'create':
      return 'talk:manage:' + (await c.create(text('roomName')))
    case 'change':
      await c.manage(id, 'rename', text('roomName'))
      return 'talk:manage:' + id
    case 'add': {
      const peer = h.peers.get(arg)
      if (peer) await c.invite(peer, id)
      return 'talk:manage:' + id
    }
    case 'do':
      if (arg === 'end' || arg === 'leave' || arg === 'remove') await c.manage(id, arg, k)
      return arg === 'remove' ? 'talk:manage:' + id : home
    case 'speak':
      await c.speak(id, text('message'))
      return 'talk:room:' + id
    default:
      return view
  }
}
