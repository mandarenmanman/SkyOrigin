import { button as btn, esc, group, hint, item, row } from '../ui'
import type { Pane } from '../panels'
import { practice, worldId } from '../net/protocol'
import type { Harbor } from '../net/harbor'
import { audit, berth, canSign, found, propose, type Book, type State } from './rules'
import { activeWorld, changeWorld, Registry } from './registry'

const board = 'world:home'
const page = 'world:detail'
const elm = (id: string) => document.getElementById(id) as HTMLInputElement
const select = (id: string, label: string, options: string) =>
  '<label class="field">' + label + '<select id="' + id + '">' + options + '</select></label>'
const brief = (key: string) => esc(key.slice(0, 7) + '…' + key.slice(-5))
const stamp = (b: Book) =>
  '<small>世界 ' + brief(b.genesis.world) + ' · 已确认 ' + b.log.length + ' 项变更</small>'
function link(key: string, h: Harbor) {
  const member = [...h.chart.members.values()].find((m) => m.key === key)
  const name = key === h.me.key ? '我' : member && h.name(member.islandId)
  return (name ? esc(name) + ' · ' : '') + brief(key)
}
function identities(b: Book) {
  return (
    '<details class="copied"><summary>创世与见证名单 · ' +
    b.genesis.seals.length +
    ' / 4</summary>' +
    b.genesis.founders
      .map(
        (k, i) =>
          '<p>' +
          (!i ? '创世玩家' : '见证人 ' + i) +
          ' · ' +
          (b.genesis.seals.some(([key]) => key === k) ? '已签署' : '待签署') +
          '</p><code class="fingerprint">' +
          esc(k) +
          '</code>',
      )
      .join('') +
    '</details>'
  )
}
function status(h: Harbor, b: Book, s: State) {
  const p = b.proposal
  if (!s.ready) return '<p>待四位创始人签齐。建立后，首批三份邀请将占用创世玩家的前三个出航泊位。</p>'
  if (!p) return hint('四方创世确认 · 已登记 ' + s.citizens.size + ' 位岛主')
  const stage = p.kind === 'join' && !p.claim ? '等待认领' : '已见证 ' + p.votes.length + ' / 3'
  return (
    '<div class="knock"><b>' +
    { join: '邀请入会', cancel: '撤销邀请', exit: '退出世界' }[p.kind] +
    ' · ' +
    stage +
    '</b>' +
    '<p>发起人　' +
    link(p.sender, h) +
    '</p>' +
    (p.kind === 'exit'
      ? '<p>退出不会归还邀请名额，也不能再次入会。</p>'
      : '<p>第 ' + p.slot + ' 泊位 · 第 ' + p.version + ' 版<br>受邀人　' + link(p.target, h) + '</p>') +
    '<details><summary>核对完整身份指纹</summary>' +
    [p.sender, p.target].map((k) => '<code class="fingerprint">' + esc(k) + '</code>').join('') +
    '</details></div>'
  )
}
function dockyard(h: Harbor, b: Book, s: State) {
  const self = s.citizens.get(h.me.key)
  if (!self) return ''
  const p = b.proposal
  let berths = ''
  for (let i = 1; i <= 6; i++) {
    const child = berth(s, h.me.key, i)
    const pending = p?.sender === h.me.key && p.slot === i
    const label = child
      ? child.active
        ? '已开通'
        : '邻岛停用'
      : pending
        ? p.kind === 'cancel'
          ? '待撤销'
          : p.claim
            ? '待确认'
            : '已发出'
        : '空闲'
    berths += btn(
      'world:invite:' + i,
      '<b>' + i + '</b><span>' + label + '</span>',
      'berth' + (child ? ' lit' : ''),
      !child && self.active && !p && !activeWorld(),
    )
  }
  return (
    '<h3 class="subtitle">我的六个出航泊位</h3><div class="berths">' +
    berths +
    '</div>' +
    (self.inviter ? hint('来航栈桥 · ' + link(self.inviter, h)) : '') +
    '<details class="copied"><summary>邀请关系 · ' +
    s.citizens.size +
    ' 人</summary>' +
    [...s.citizens.values()]
      .map(
        (m) =>
          '<p>' +
          link(m.key, h) +
          (m.active ? '' : ' · 已退出') +
          '<br><small>' +
          (m.inviter ? '来自 ' + link(m.inviter, h) + ' 第 ' + m.slot + ' 泊位' : '创世玩家') +
          '</small></p>',
      )
      .join('') +
    '</details>'
  )
}
function details(h: Harbor, b: Book, s: State): Pane {
  const p = b.proposal
  const signed = canSign(b, h.me.key)
  const member = s.citizens.get(h.me.key)
  const inGame = activeWorld()
  return {
    title: esc(h.logbook.name(b.genesis.name)),
    back: inGame ? 'dock' : board,
    body:
      stamp(b) +
      status(h, b, s) +
      (!inGame && signed ? btn('world:sign', signed) : '') +
      (!inGame && p?.kind === 'join' && p.sender === h.me.key
        ? btn('world:cancel', '提出撤销邀请', 'alt')
        : '') +
      identities(b) +
      dockyard(h, b, s) +
      (inGame
        ? btn('world:practice', '回练习岛管理记录')
        : group(btn('world:export', '带走记录', 'alt'), btn('world:import', '合并回签', 'alt'))) +
      (member?.active && !inGame ? btn('world:enter', '进入受邀世界') : '') +
      (member?.active && !inGame && !p ? btn('world:exit', '申请退出世界', 'alt') : '') +
      hint('新申请须由四位固定见证人中至少三位签署。申请未确认前无法继续发出新邀请。'),
  }
}
function incoming(h: Harbor, b: Book, s: State): Pane {
  return {
    title: '核对世界记录',
    back: board,
    body:
      '<h3>' +
      esc(h.logbook.name(b.genesis.name)) +
      '</h3>' +
      stamp(b) +
      status(h, b, s) +
      identities(b) +
      hint('请与熟人核对身份指纹和世界编号。合并只保存他人的有效签名，仍需你单独决定是否签署。') +
      '<code class="fingerprint">' +
      esc(b.genesis.world) +
      '</code>' +
      btn('world:adopt', '合并到本机'),
  }
}

export class Desk {
  private registry?: Registry
  private harbor: Harbor
  private present: (screen: string, p: Pane) => void
  private save: () => void
  constructor(h: Harbor, present: (screen: string, p: Pane) => void, save: () => void) {
    this.harbor = h
    this.present = present
    this.save = save
  }
  async act(view: string) {
    const h = this.harbor,
      me = h.me
    const r = (this.registry ??= new Registry(me))
    const [, op, arg] = view.split(':')
    const show = (p: Pane) => this.present(view, p)
    const detail = () => this.present(page, details(h, r.book!, r.state!))
    const b = r.book
    const friends = [...h.chart.members.values()].filter(
      (m) => m.key !== me.key && !h.logbook.blocked.has(m.key),
    )
    const option = (m: (typeof friends)[number]) =>
      '<option value="' + m.key + '">' + link(m.key, h) + '</option>'
    if (activeWorld() && op !== 'practice' && op !== 'switchBack') {
      await r.choose(worldId)
      return detail()
    }
    switch (op) {
      case 'home': {
        const list = await r.list()
        return show({
          title: '受邀小世界',
          back: 'dock',
          body:
            '<p>四位朋友一起创世。之后每位岛主一生可以直接邀请六人。当前在练习岛，物资和私藏不会带入新世界。</p>' +
            group(btn('world:new', '一起创世'), btn('world:import', '导入记录', 'alt')) +
            list
              .map((w) =>
                row('world:choose:' + w.id, esc(h.logbook.name(w.name)), brief(w.id), item('island')),
              )
              .join('') +
            row('net:members', '登记测试伙伴', '建世界前交换成员凭证，核对身份指纹。', item('people')) +
            row('world:help', '创世与入会步骤', '用文件交换签名，支持错时回签。', item('scroll')),
        })
      }
      case 'help':
        return show({
          title: '创世与入会',
          back: board,
          body: '<article><h3>一份记录，四位签署人</h3><p>在练习岛登记三位朋友，创建世界后点「带走记录」。将同一份文件私下交给三人。朋友导入、核对、合并，分别签署并导出回签。</p><p>发起人依次合并回签，把签齐的记录发回三位伙伴。全员合并后，各自选择「进入受邀世界」。</p><h3>邀请新成员</h3><p>回练习岛登记受邀人。点空闲泊位，签发邀请并交给对方认领。认领版交给四位见证人，合并其中三人的回签，把确认版交给所有成员再进入世界。</p><p>每轮只处理一项申请。若发生分票，请保持等待，不要清空见证人的浏览器数据。此版本只面向熟人试验。</p></article>',
        })
      case 'new':
        return show({
          title: '共同创世',
          back: board,
          body:
            friends.length < 3
              ? hint('需要先核对三位朋友的身份指纹，当前已登记 ' + friends.length + ' 人。') +
                btn('net:members', '前往登记')
              : '<label class="field">世界名<input id="realm" maxlength="16" value="云海初晴"></label>' +
                [1, 2, 3]
                  .map((i) =>
                    select(
                      'founder' + i,
                      '第 ' + i + ' 位创始伙伴',
                      friends
                        .map((m, j) =>
                          option(m).replace('<option ', '<option ' + (i === j + 1 ? 'selected ' : '')),
                        )
                        .join(''),
                    ),
                  )
                  .join('') +
                hint('你和三位朋友将成为固定见证人。建成后占用你的前三个泊位。') +
                btn('world:create', '签发三份创世邀请'),
        })
      case 'create':
        await r.store(
          await found(
            me,
            elm('realm').value,
            [1, 2, 3].map((n) => elm('founder' + n).value),
          ),
          true,
        )
        return detail()
      case 'choose':
        await r.choose(arg)
        return detail()
      case 'import':
        return show({
          title: '导入世界记录',
          back: board,
          body:
            '<label class="file-label">选择 JSON 文件<input id="council-file" type="file" accept=".json,application/json"></label>' +
            '<label class="field">或粘贴记录<textarea id="council-input" spellcheck="false" maxlength="2097152"></textarea></label>' +
            btn('world:check', '检查签名与历史'),
        })
      case 'check': {
        const file = elm('council-file').files?.[0]
        if (file && file.size > 2097152) throw new Error('文件超过 2 MiB')
        await r.preview(file ? await file.text() : elm('council-input').value.trim())
        return show(incoming(h, r.incoming!, await audit(r.incoming!)))
      }
      case 'adopt':
        if (r.incoming) await r.store(r.incoming)
        return detail()
      case 'export': {
        const text = JSON.stringify(b)
        return show({
          title: '带走记录',
          back: page,
          body:
            stamp(b!) +
            hint('仅含公开身份、邀请关系、申请与签名。只交给相关玩家。') +
            '<textarea id="ledger" aria-label="世界记录" readonly class="outgoing">' +
            esc(text) +
            '</textarea>' +
            group(
              btn('world:copy', '复制', 'alt'),
              '<a class="btn" download="SkyOrigin-' +
                b!.genesis.world.slice(0, 8) +
                '-' +
                b!.log.length +
                '.json" href="data:application/json;charset=utf-8,' +
                encodeURIComponent(text) +
                '">保存文件</a>',
            ),
        })
      }
      case 'copy':
        elm('ledger').select()
        try {
          await navigator.clipboard.writeText(elm('ledger').value)
        } catch {
          if (!document.execCommand('copy')) throw new Error('请复制选中内容')
        }
        document.querySelector('[data-do="world:copy"]')!.textContent = '已复制'
        return
      case 'sign':
        await r.sign()
        return detail()
      case 'invite': {
        const available = friends.filter((m) => !r.state!.citizens.has(m.key))
        return show({
          title: '第 ' + Number(arg) + ' 出航泊位',
          back: page,
          body: available.length
            ? select('applicant', '邀请一位已核实的朋友', available.map(option).join('')) +
              hint('签发后须等待本人认领。确认入会才消耗名额，撤销也需见证。') +
              btn('world:send:' + arg, '签发邀请')
            : hint('还没有其他可邀请的朋友。') + btn('net:members', '登记成员凭证'),
        })
      }
      case 'send':
        await r.store(await propose(b!, me, 'join', elm('applicant').value, Number(arg)))
        return detail()
      case 'cancel':
        await r.store(await propose(b!, me, 'cancel', b!.proposal!.target, b!.proposal!.slot))
        return detail()
      case 'exit':
        return show({
          title: '退出世界',
          back: page,
          body:
            '<p>申请经见证后，这个账号将不能重新进入本世界。历史和已使用名额会保留。要临时离开，只需返回练习岛。</p>' +
            btn('world:retire', '签署退出申请', 'danger'),
        })
      case 'retire':
        await r.store(await propose(b!, me, 'exit', me.key, 0))
        return detail()
      case 'enter':
      case 'practice':
        return show({
          title: '切换岛屿',
          back: page,
          body:
            '<p>本机会保存当前进度并断开直连。每个世界有各自的家园、书架、相册和航图。</p>' +
            btn(op === 'practice' ? 'world:switchBack' : 'world:switch', '保存并切换'),
        })
      case 'switchBack':
      case 'switch':
        this.save()
        return changeWorld(op === 'switch' ? b!.genesis.world : practice)
      default:
        return detail()
    }
  }
}
