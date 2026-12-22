import { esc, group, button as btn, hint, item, row } from '../ui'
import { toggle } from '../workshop'
import { form, exportCode } from '../net/panes'
import { available, nowSeconds, scope, type Entry, type NodeInfo } from './entry'
import type { RelayPort } from './port'
import type { Pane } from '../panels'
import type { Harbor } from '../net/harbor'

const back = 'relay:home'
const brief = (s: string) => esc(s.slice(0, 8) + '…' + s.slice(-5))
const code = (s: string) => '<code class="fingerprint">' + esc(s) + '</code>'
const subtitle = (s: string) => '<h3 class="subtitle">' + s + '</h3>'
const expiry = (s: number) => new Date(s * 1000).toLocaleString('zh-CN', { hour12: false })
const address = (node: NodeInfo) => code(node.url + ' · ' + node.id)
const check = (node: NodeInfo) =>
  `<label class="check relay-option"><input name="endpoint" type="checkbox" value="${node.id}"><span>${esc(node.url)}<small>${node.id}</small></span></label>`
const selected = () =>
  [...document.querySelectorAll<HTMLInputElement>('[name=endpoint]:checked')].map((n) => n.value)
const labels = {
  new: '已收录签名入口',
  old: '已有更新版本，旧入口已忽略',
  expired: '已到期，保留版本记录',
  withdrawn: '岛主已撤回入口',
  conflict: '入口冲突，已停用',
  duplicate: '本机已有这份入口',
}
const field = (id: string) =>
  document.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('#' + id)!.value.trim()
const describe = (e: Entry) =>
  '第 ' +
  e.seq +
  ' 版 · ' +
  (!e.relays.length ? '已撤回' : available(e) ? expiry(e.expiresAt) + ' 到期' : '已过期')
const audience = (h: Harbor, key: string) => {
  if (key === 'public') return '随公开名片转发'
  const member = [...h.chart.members.values()].find((m) => m.key === key)
  return '仅 ' + esc(member ? h.name(member.islandId) : '指定好友') + ' · ' + brief(key)
}
function home(p: RelayPort): Pane {
  const { h, contact } = p
  const closed = h.mode === 'closed'
  const listening = [...p.nodes.values()].filter((n) => p.active(n.node.id))
  const entries = [...p.directory.entries.values()].filter(
    (e) => available(e) && !p.directory.conflicts.has(scope(e)),
  )
  const notes = [...p.directory.entries.values()].filter((e) => !entries.includes(e))
  const current = contact.current
  return {
    title: '社区中继',
    back: 'net:chart',
    body:
      (current
        ? call(p)
        : contact.history.length
          ? row('relay:history', '最近联系', esc(contact.history[0]), item('mail'))
          : '') +
      (closed
        ? row('net:settings', '云港已封闭', '打开云港后才能使用中继。', item('settings'))
        : toggle(
            p.enabled ? 'relay:off' : 'relay:help',
            p.enabled ? '允许社区信令' : '社区信令已关闭',
            p.enabled
              ? '关停将撤回分享、取消登记和自动连接。'
              : '允许后再逐个选择自建节点。好友发现单独开启。',
            item('compass'),
            p.enabled,
          )) +
      group(btn('relay:import', '导入入口', 'alt'), btn('relay:add', '收藏节点', 'alt')) +
      (entries.length
        ? subtitle('好友入口') +
          entries
            .map((e) =>
              row(
                'relay:pick:' + e.signature,
                esc(h.name(e.islandId)) + ' · ' + (e.audience === 'public' ? '公开' : '私发'),
                describe(e),
                item('island'),
              ),
            )
            .join('')
        : '') +
      subtitle('我的节点 · 已登记 ' + listening.length) +
      ([...p.nodes.values()]
        .map((r) =>
          row(
            'relay:node:' + r.node.id,
            esc(new URL(r.node.url).host),
            (r.until && r.until <= nowSeconds()
              ? '登记已到期'
              : r.until && r.until - nowSeconds() < 120
                ? '即将到期'
                : esc(r.status)) +
              (r.auto ? ' · 自动' : '') +
              ' · ' +
              brief(r.node.id),
            item('compass'),
          ),
        )
        .join('') || hint('拜访好友只需导入对方的入口。想接待朋友，可先收藏可信节点并登记。')) +
      (listening.length ? btn('relay:share', '选择登记并分享') : '') +
      (p.issued.size
        ? subtitle('我发出的入口') +
          [...p.issued.values()]
            .map(({ entry: e }) =>
              row(
                'relay:out:' + e.audience,
                audience(h, e.audience),
                describe(e) + (available(e) && !p.isShared(e) ? ' · 请重新签发' : ''),
                item('scroll'),
              ),
            )
            .join('')
        : '') +
      (notes.length
        ? subtitle('历史入口') +
          notes
            .map((e) =>
              hint(
                esc(h.name(e.islandId)) +
                  ' · ' +
                  (e.audience === 'public' ? '公开' : '私发') +
                  ' · ' +
                  (p.directory.conflicts.has(scope(e)) ? '同版本冲突，已停用' : describe(e)),
              ),
            )
            .join('')
        : '') +
      hint('节点仅协助交换信令。登岛、聊天与书页都需要玩家直连。') +
      btn('net:members', '核对成员身份指纹', 'alt'),
  }
}
function call(p: RelayPort) {
  const c = p.contact.current
  if (!c) return ''
  const k = c.k
  return (
    '<div class="knock"><b>' +
    esc(p.contact.history[0] ?? '正在联系') +
    '</b>' +
    hint('本次节点 · ' + esc(new URL(c.session.node.url).host)) +
    (p.contact.incoming && k
      ? code(k.from) +
        hint('核对身份指纹后再同意。该节点和对方将收到本机直连地址，登岛仍要另行同意。') +
        group(btn('relay:no:' + k.call, '婉拒联系', 'alt'), btn('relay:yes:' + k.call, '同意联系'))
      : btn('relay:cancel', '取消本次联系', 'alt')) +
    '</div>'
  )
}
export class RelayViews {
  private plan?: ReturnType<RelayPort['preview']>
  private h: Harbor
  constructor(h: Harbor) {
    this.h = h
  }
  private entry(signature: string) {
    const e = [...this.h.relay.directory.entries.values()].find((v) => v.signature === signature)
    if (!e) throw new Error('入口已更新，请从云港重新选择。')
    return e
  }
  async act(screen: string) {
    const p = this.h.relay
    const [, op, id, arg] = screen.split(':')
    switch (op) {
      case 'on':
      case 'off':
        await p.enable(op === 'on')
        break
      case 'addNode': {
        const node = { url: field('relay-url'), id: field('relay-id') }
        await p.favorite(node)
        return 'relay:node:' + node.id
      }
      case 'saveNode': {
        const n = this.entry(id).relays.find((n) => n.id === arg)
        if (n) await p.favorite(n)
        return 'relay:pick:' + id
      }
      case 'auto':
        await p.automatic(id)
        return 'relay:node:' + id
      case 'listen':
        p.listen(id)
        break
      case 'stop':
      case 'remove':
        await p.stop(id, op === 'remove')
        break
      case 'preview':
        this.plan = p.preview(field('audience'), selected())
        return screen
      case 'publish': {
        const plan = this.plan
        if (!plan) throw new Error('请重新选择登记。')
        await p.share(plan)
        this.plan = undefined
        return 'relay:out:' + plan.audience
      }
      case 'revoke':
        await p.withdraw(id)
        return 'relay:out:' + id
      case 'read':
        p.update(labels[await p.import(field('incoming'))])
        break
      case 'contact':
        p.contact.start(this.entry(id), selected())
        break
      case 'yes':
      case 'no':
        await p.contact.decide(op === 'yes', id)
        break
      case 'cancel':
        p.contact.cancel()
        break
      default:
        return screen
    }
    return back
  }
  pane(screen: string): Pane {
    const h = this.h,
      p = h.relay
    const [, op, id] = screen.split(':')
    switch (op) {
      case 'help':
        return {
          title: '允许社区信令',
          back,
          body:
            '<article><p>节点能看见你的网络地址、世界、账号指纹和联系对象。双方同意后，节点还会转交直连候选地址。</p><p>启用后，已核验的公开入口可以随名片转发。收到的地址不会自动连接。请只选信任的节点。</p></article>' +
            group(btn(back, '暂不启用', 'alt'), btn('relay:on', '我了解，启用')),
        }
      case 'history':
        return {
          title: '最近联系',
          back,
          body: p.contact.history.map((s) => hint(esc(s))).join('') + btn('net:chart', '查看航图'),
        }
      case 'import':
        return {
          title: '核验好友入口',
          back,
          body:
            hint('仅接收已登记成员签发的入口。导入时不访问节点。') +
            form('入口文件') +
            btn('relay:read', '核验并收录'),
        }
      case 'add':
        return {
          title: '收藏可信节点',
          back,
          body:
            '<label class="field">接入地址<input id="relay-url" type="url" maxlength="300" placeholder="wss://…/relay" spellcheck="false"></label>' +
            '<label class="field">节点指纹<input id="relay-id" maxlength="48" spellcheck="false" autocomplete="off"></label>' +
            hint('向运营者核对完整身份指纹。收藏不会连接或登记。') +
            btn('relay:addNode', '仅收藏'),
        }
      case 'node': {
        const r = p.nodes.get(id)
        if (!r) break
        const s = r.session
        return {
          title: '中继详情',
          back,
          body:
            address(r.node) +
            subtitle(esc(r.status)) +
            (s?.active
              ? hint('握手 ' + s.latency + ' ms · 最多 ' + s.capacity + ' 条连接 · 登记期 ' + s.ttl + ' 秒')
              : '') +
            (r.until ? hint('自动续期 · 当前登记至 ' + expiry(r.until)) : '') +
            (p.allowed
              ? toggle(
                  'relay:auto:' + id,
                  '允许自动登记',
                  '以后载入云港时自动连接此节点。',
                  item('compass'),
                  r.auto,
                ) +
                (s
                  ? btn('relay:stop:' + id, '取消登记并撤回相关入口', 'alt')
                  : btn('relay:listen:' + id, '连接并登记本岛'))
              : btn('relay:help', '了解并启用社区信令')) +
            hint('运营者可见本岛身份指纹和网络地址。登记完成后，仍需单独选择分享对象。') +
            btn('relay:remove:' + id, '停止并移除节点', 'danger'),
        }
      }
      case 'share': {
        const members = [...h.chart.members.values()].filter(
          (m) => m.key !== h.me.key && !h.logbook.blocked.has(m.key),
        )
        const options =
          members
            .map((m) => `<option value="${m.key}">${esc(h.name(m.islandId))} · ${brief(m.key)}</option>`)
            .join('') + (h.mode === 'open' ? '<option value="public">公开 · 允许随名片转发</option>' : '')
        return {
          title: '选择入口范围',
          back,
          body:
            (options
              ? `<label class="field">交给谁<select id="audience">${options}</select></label>`
              : row('net:members', '请先登记好友', '隐居时只能私发给指定成员。', item('mail'))) +
            subtitle('勾选已登记的节点') +
            [...p.nodes.values()]
              .filter((r) => p.active(r.node.id))
              .map((r) => check(r.node) + hint('登记至 ' + expiry(r.until)))
              .join('') +
            (options ? btn('relay:preview', '预览接收范围') : ''),
        }
      }
      case 'preview': {
        const plan = this.plan
        if (!plan) break
        return {
          title: '确认分享',
          back: 'relay:share',
          body:
            subtitle(audience(h, plan.audience)) +
            (plan.audience === 'public' ? hint('公开名片和入口都可被转发。') : code(plan.audience)) +
            plan.relays.map(address).join('') +
            hint(
              '入口到 ' +
                expiry(plan.expiresAt) +
                ' 失效。对方会看到本岛与这些节点的关联。在线好友会通过直连收到，其他人可凭文件导入。',
            ) +
            btn('relay:publish', '签发并分享'),
        }
      }
      case 'out': {
        const bundle = p.issued.get(id)
        if (!bundle) break
        const e = bundle.entry
        return {
          title: e.relays.length ? '交付入口' : '交付撤回记录',
          back,
          body:
            subtitle(audience(h, id)) +
            hint(describe(e)) +
            (p.isShared(e) || !e.relays.length
              ? exportCode(JSON.stringify(bundle), 'relay')
              : hint('原登记已失效，请重新签发。')) +
            (e.relays.length
              ? btn('relay:revoke:' + id, '撤回此入口', 'danger')
              : hint('直连的接收方已获通知。可把这份记录交给其他持有旧入口的朋友。')),
        }
      }
      case 'pick': {
        const e = this.entry(id)
        const connected = h.peers.has(e.islandId)
        return {
          title: '联系 ' + esc(h.name(e.islandId)),
          back,
          body:
            hint((e.audience === 'public' ? '公开入口' : '只发给你') + ' · ' + describe(e)) +
            code(e.owner) +
            (connected
              ? btn('net:peer:' + e.islandId, '已经直连 · 查看岛屿')
              : !p.allowed
                ? btn('relay:help', '了解并启用社区信令')
                : !p.canUse(e)
                  ? hint('入口已失效或存在冲突。')
                  : subtitle('只勾选本次信任的节点') +
                    e.relays
                      .map(
                        (n) =>
                          check(n) +
                          (p.nodes.has(n.id)
                            ? hint('已收藏此节点身份')
                            : btn('relay:saveNode:' + id + ':' + n.id, '另存为收藏', 'alt')),
                      )
                      .join('') +
                    hint(
                      '按上列顺序尝试。节点可见你的身份，岛主同意后交换直连地址。被拒绝会立即停止，不登记本岛。',
                    ) +
                    btn('relay:contact:' + id, '仅本次使用并联系')),
        }
      }
    }
    return home(p)
  }
}
