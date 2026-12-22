import { resources, type Island, type Resource } from '../state'
import type { Pane } from '../panels'
import type { Harbor } from '../net/harbor'
import { button as btn, row, hint, esc, group, item, chip } from '../ui'
import { role, stage, terms, yards, type Entry, type Lane } from './model'
import type { Member } from '../net/protocol'
import ferry from '../assets/cloud-ferry.svg'

const home = 'trade:home',
  ledger = 'trade:ledger'
const cargo = (l: Lane, n = l.lots) =>
  n * l.count + ' 份' + resources[l.give] + ' 换 ' + n * l.price + ' 份' + resources[l.want]
const label = (h: Harbor, m: Member) => esc(h.name(m.islandId)) + ' · ' + esc(m.key.slice(0, 6))
const section = (s: string) => '<h3 class="subtitle">' + s + '</h3>'
const stack = (s: Island) =>
  '<div class="trade-stock">' +
  Object.entries(s.stock)
    .map(([k, v]) => chip(k, v))
    .join('') +
  '</div>'
function ticket(l: Lane, n = l.lots) {
  return `<div class="cargo-slip">
    <div>${item(l.give)}<strong>${l.count * n} 份${resources[l.give]}</strong><small>去程 · 每批 ${l.count} 份</small></div>
    <span class="load-arrow">⇄<small>${n} 批</small></span>
    <div>${item(l.want)}<strong>${l.price * n} 份${resources[l.want]}</strong><small>回程 · 每批 ${l.price} 份</small></div>
  </div>`
}
function heading(h: Harbor, s: Island) {
  const t = h.trade
  return (
    `<div class="port-line"><img src="${ferry}" alt=""><div><strong>${t.capacity.name}</strong><small>每程 ${t.capacity.capacity} 份 · 航线 ${t.book.lines.length} / ${t.capacity.lines}</small></div>
    <button class="yard-go" data-do="trade:yard">${item('build')}船坞</button></div>` + stack(s)
  )
}
function status(h: Harbor, e: Entry) {
  const d = e.deal,
    pos = role(d.bill, h.me.key)
  if (stage(d) === 2)
    return (d.taken === 0 ? '已退货' : d.taken === d.bill.lots ? '已结清' : '部分成交') + ' · 双签'
  if (pos === 'keeper' && !e.carrying) return '代管邀请'
  if (stage(d) === 1) return '买家已签 · 待结算'
  if (pos === 'buyer') return '请核对来货'
  if (e.sent.includes(d.bill.buyer.key)) return '买家已收单'
  if (e.sent.length) return '代管人已收单'
  return '备货待送'
}
function billRow(h: Harbor, e: Entry) {
  const d = e.deal,
    b = d.bill
  const name = role(b, h.me.key) === 'vendor' ? b.buyer : b.vendor
  return row(
    'trade:order:' + b.signature,
    (e.unread ? '新 · ' : '') + status(h, e),
    label(h, name) + '<br>' + cargo(b),
    item(b.give),
  )
}
function main(h: Harbor, s: Island): Pane {
  const t = h.trade
  const attention = t.book.orders.filter(
    (e) => e.unread || (stage(e.deal) !== 2 && e.deal.bill.buyer.key === h.me.key),
  )
  return {
    title: '商船货栈',
    back: 'dock',
    body:
      heading(h, s) +
      group(btn('trade:new', '开辟航线'), btn(ledger, '货单簿 ' + t.book.orders.length, 'alt')) +
      (attention.length
        ? section('船期来信') +
          attention
            .slice(0, 4)
            .map((e) => billRow(h, e))
            .join('')
        : '') +
      section('常跑的商路') +
      (t.book.lines
        .map((l) =>
          row(
            'trade:line:' + l.id,
            label(h, l.buyer),
            cargo(l) + (l.keeper ? ' · 可代管' : ''),
            item(l.give),
          ),
        )
        .join('') || hint('选一座认识的岛，定下每批货物和回程所需。保存航线后，每趟出发前都由你确认。')) +
      row('atlas:layer:trade', '在云海图看商路', '查看航线与来货岛屿', item('compass')) +
      row('trade:help', '商船如何交货', '先备货再发航，买家可分批签收或整单退回。', item('book')),
  }
}
function editor(h: Harbor, s: Island, target?: string): Pane {
  const choices = [...h.chart.members.values()].filter(
    (m) => m.key !== h.me.key && !h.logbook.blocked.has(m.key),
  )
  const options = (selected?: string) =>
    choices
      .map(
        (m) =>
          `<option value="${m.islandId}" ${m.islandId === selected ? 'selected' : ''}>${label(h, m)}${h.byKey(m.key) ? ' · 已连接' : ''}</option>`,
      )
      .join('')
  const goods = (name: string, caption: string, r: Resource) =>
    `<label for="${name}" class="field">${caption}<select id="${name}">${Object.entries(resources)
      .map(([k, v]) => `<option value="${k}" ${k === r ? 'selected' : ''}>${v}</option>`)
      .join('')}</select></label>`
  const amount = (id: string, title: string, max: number, value: number) =>
    `<label for="${id}" class="field">${title}<select id="${id}">${Array.from({ length: max }, (_, i) => `<option ${i + 1 === value ? 'selected' : ''}>${i + 1}</option>`).join('')}</select></label>`
  const max = h.trade.capacity.capacity
  return {
    title: '开辟航线',
    back: home,
    body: choices.length
      ? stack(s) +
        `<label for="buyer" class="field">收货岛主<select id="buyer">${options(target)}</select></label>
 <div class="cargo-row">${goods('give', '运出', 'wood')}${amount('count', '每批份数', max, 2)}</div>
 <div class="cargo-row">${goods('want', '换回', 'wheat')}${amount('price', '每批份数', max, 1)}</div>
 <div class="cargo-row">${amount('lots', '批数', 4, 1)}
 <label for="keeper" class="field">指定代管人<select id="keeper"><option value="">仅双方直送</option>${options()}</select></label></div>` +
        '<div id="load-preview" aria-live="polite"></div>' +
        hint('每程至多 ' + max + ' 份。代管人需分别认识买卖双方。请先在云港互相核对身份。') +
        btn('trade:add', '保存航线') +
        hint('保存不会扣库存。航线仅自己可见，出航时向对方和指定代管人披露货单。')
      : hint('先与一位朋友连接并核对身份，才可以给他发货。') + btn('find:home', '寻找朋友'),
  }
}
function readLane(h: Harbor): Lane {
  const value = (id: string) => document.querySelector<HTMLSelectElement>('#' + id)!.value
  return {
    give: value('give') as Resource,
    count: Number(value('count')),
    want: value('want') as Resource,
    price: Number(value('price')),
    lots: Number(value('lots')),
    buyer: h.chart.members.get(value('buyer'))!,
    keeper: value('keeper') ? h.chart.members.get(value('keeper'))! : null,
  }
}
export function updateLoad(h: Harbor) {
  const preview = document.getElementById('load-preview')
  if (!preview) return
  const l = readLane(h)
  const valid = terms(l, h.trade.capacity.capacity)
  preview.textContent = valid ? cargo(l) : '请核对收货人、代管人、货物和总载量。'
  const submit = document.querySelector<HTMLButtonElement>('[data-do="trade:add"]')
  if (submit) submit.disabled = !valid
}
function order(h: Harbor, s: Island, e: Entry): Pane {
  const d = e.deal,
    b = d.bill,
    me = h.me.key,
    pos = role(b, me),
    sig = b.signature
  const clocks = new Date(b.at).toLocaleString('zh-CN')
  const out = pos === 'vendor',
    keeper = pos === 'keeper',
    buyer = pos === 'buyer'
  const choices = Array.from({ length: b.lots }, (_, i) => b.lots - i)
  const receipt = stage(d) === 2
  const pending = stage(d) === 0
  const resend = (!keeper || e.carrying) && (out || keeper || (buyer && stage(d) === 1))
  return {
    title: '货单 · ' + status(h, e),
    back: ledger,
    body:
      hint(clocks + ' · 编号 ' + esc(b.id.slice(0, 10))) +
      '<div class="manifest"><b>发货　' +
      label(h, b.vendor) +
      '</b><b>收货　' +
      label(h, b.buyer) +
      '</b>' +
      (b.keeper ? '<b>代管　' + label(h, b.keeper) + '</b>' : '') +
      '</div>' +
      ticket(b) +
      (pending
        ? hint(
            out
              ? '整批已离库，等买家签收或退回。'
              : keeper
                ? '只保存与转交签名原件，不扣你的物资。'
                : '请核对商家身份指纹与价格。签收时扣款并入库，未收部分整批退还。',
          )
        : section('结算清单') +
          hint('签收 ' + d.taken + ' 批 · 退回 ' + (b.lots - d.taken!) + ' 批') +
          hint(
            '买家获得 ' +
              b.count * d.taken! +
              ' 份' +
              resources[b.give] +
              '，支付 ' +
              b.price * d.taken! +
              ' 份' +
              resources[b.want] +
              '。',
          ) +
          hint(receipt ? '商家已结算，双方签名已核对。' : '买家已签署，待商家收到后结算。')) +
      (keeper && !e.carrying && !receipt
        ? btn('trade:carry:' + sig, '接下委托并转交') +
          hint('已接委托会在与下一方连接后自动转交。双方也能自行直送。')
        : '') +
      (buyer && pending
        ? stack(s) +
          '<label for="take" class="field">一次签收，余货退回<select id="take">' +
          choices
            .map(
              (n) =>
                `<option value="${n}" ${s.stock[b.want] < n * b.price ? 'disabled' : ''}>${n} 批 · 收 ${n * b.count} 份${resources[b.give]}，付 ${n * b.price} 份${resources[b.want]}</option>`,
            )
            .join('') +
          '</select></label>' +
          group(
            btn('trade:return:' + sig, '整单退回', 'alt'),
            btn('trade:take:' + sig, '核对签收', 'btn', s.stock[b.want] >= b.price),
          )
        : '') +
      (resend
        ? hint(
            e.sent.length
              ? '本阶段已有 ' + e.sent.length + ' 位收件人保存凭证。'
              : '待送达 · 保持连接，或在下次联机时自动重试。',
          ) + btn('trade:retry:' + sig, '重送同一份凭证', 'alt')
        : '') +
      '<details class="copied"><summary>核对原始签名</summary><p>发货人</p><code class="fingerprint">' +
      esc(b.vendor.key) +
      '</code><p>发货签名</p><code class="fingerprint">' +
      esc(b.signature) +
      '</code>' +
      (d.decision ? '<p>买家签名</p><code class="fingerprint">' + esc(d.decision) + '</code>' : '') +
      (d.receipt ? '<p>结算签名</p><code class="fingerprint">' + esc(d.receipt) + '</code>' : '') +
      '</details>' +
      btn(home, '回到商船货栈', 'alt'),
  }
}
export function tradePage(h: Harbor, s: Island, screen: string): Pane {
  const t = h.trade,
    b = t.book
  if (t.error)
    return {
      title: '货单待核对',
      back: 'dock',
      body: hint('本地账本校验失败，已暂停出航与结算。请保留原始存档。'),
    }
  const [, op, id, n] = screen.split(':')
  const line = b.lines.find((l) => l.id === id)
  const entry = t.entry(id)
  if (op === 'yard') {
    const level = b.level + 1,
      y = yards[level]
    return {
      title: '扩建云港',
      back: 'dock',
      body:
        heading(h, s) +
        yards
          .map(
            (e, i) =>
              '<div class="yard-step ' +
              (b.level === i ? 'now' : '') +
              '">' +
              item(['wood', 'build', 'compass'][i]) +
              '<div><b>' +
              e.name +
              (b.level === i ? ' · 当前' : '') +
              '</b><small>每程 ' +
              e.capacity +
              ' 份，可存 ' +
              e.lines +
              ' 条商业航线</small></div></div>',
          )
          .join('') +
        (y
          ? section('下一级 · ' + y.name) +
            hint('修建需要 ' + y.wood + ' 份木材和 ' + y.wheat + ' 份小麦。') +
            btn('trade:build:' + level, '确认扩建', 'btn', s.stock.wood >= y.wood && s.stock.wheat >= y.wheat)
          : hint('已建成远洋云港。')) +
        hint('扩建只影响商船和货栈。邀请新成员的六个泊位始终独立。') +
        btn(home, '前往货栈', 'alt'),
    }
  }
  if (op === 'help')
    return {
      title: '商船如何交货',
      back: home,
      body:
        section('一趟船，一张货单') +
        hint('选择买家、货物、价格与批数。每次出航先从仓库拨出实物，任何人都不能代替买家签收。') +
        section('买家点货') +
        hint('一次确定收几批，余量退回。入库与扣款一起写入本机，商家收到签收后才把货款和退货入库。') +
        section('离岛代管') +
        hint(
          '出发前可指定一位双方认识的代管人。他同意后代转原件，无法改价。即使三方从未同时在线，也可在依次重连后送完。',
        ) +
        section('断线与风险') +
        hint(
          '重连时重送同一份凭证。发货后不能单方面取回，未签收货物可能长期在途。请从小额开始。没有在线设备就不会配送。',
        ) +
        hint('当前每个本机账本最多 512 张货单，同一交易伙伴最多 4 笔待结。'),
    }
  if (op === 'ledger')
    return {
      title: '货单簿',
      back: home,
      body:
        (b.orders.map((e) => billRow(h, e)).join('') ||
          hint('还没有货单。发出或收到货物后，原件会保存在这里。')) +
        row('trade:help', '收据如何核对', '签名与断线重送规则', item('book')),
    }
  if (op === 'new') return editor(h, s, id)
  if (op === 'line' && line) {
    const ready = [line.buyer, line.keeper].some(
      (m) => m && h.byKey(m.key)?.link.features.includes('freight/1'),
    )
    return {
      title: '商路 · ' + esc(h.name(line.buyer.islandId)),
      back: home,
      body:
        heading(h, s) +
        ticket(line) +
        hint('收货人 · ' + label(h, line.buyer)) +
        (line.keeper ? hint('指定代管 · ' + label(h, line.keeper)) : '') +
        hint(
          '出航将从仓库扣出 ' +
            line.lots * line.count +
            ' 份' +
            resources[line.give] +
            '。须等指定买家签收或退货，发出后无法单方面取回。',
        ) +
        (ready ? '' : hint('请先连接使用新版的收货人或代管人。')) +
        btn(
          'trade:send:' + line.id,
          '确认装货出航',
          'btn',
          ready && s.stock[line.give] >= line.count * line.lots,
        ) +
        row('atlas:locate:' + line.buyer.key, '查看目的地', '前往云海图联系岛主', item('compass')) +
        btn('trade:drop:' + line.id, '收起此航线', 'alt') +
        hint('收起后保留历史货单和待结款。'),
    }
  }
  if (op === 'order' && entry) return order(h, s, entry)
  if (op === 'confirm' && entry) {
    const b = entry.deal.bill
    return {
      title: Number(n) ? '签收确认' : '确认退回',
      back: 'trade:order:' + id,
      body:
        stack(s) +
        (Number(n)
          ? ticket(b, Number(n)) +
            hint(
              '入库 ' +
                Number(n) * b.count +
                ' 份' +
                resources[b.give] +
                '，扣除 ' +
                Number(n) * b.price +
                ' 份' +
                resources[b.want] +
                '。',
            )
          : hint('此次不收货，不支付物资。')) +
        hint('退回 ' + (b.lots - Number(n)) + ' 批，确认后不能更改。') +
        btn('trade:buy:' + id + ':' + n, Number(n) ? '签收并入库' : '确认整单退回'),
    }
  }
  return main(h, s)
}
export async function tradeAction(h: Harbor, screen: string) {
  const t = h.trade
  const [, op, id, n] = screen.split(':')
  const order = 'trade:order:' + id
  switch (op) {
    case 'build':
      t.build(Number(id))
      return 'trade:yard'
    case 'add': {
      const lane = readLane(h)
      const id = t.add(lane)
      h.logbook.see(lane.buyer, 'commerce', undefined, false)
      await h.logbook.persist()
      return 'trade:line:' + id
    }
    case 'drop':
      t.remove(id)
      return home
    case 'send':
      return 'trade:order:' + (await t.dispatch(id))
    case 'order':
      t.read(id)
      return order
    case 'carry':
      t.acceptCarry(id)
      return order
    case 'retry':
      t.resend(id)
      return order
    case 'return':
      return 'trade:confirm:' + id + ':0'
    case 'take':
      return 'trade:confirm:' + id + ':' + document.querySelector<HTMLSelectElement>('#take')!.value
    case 'buy':
      await t.buy(id, Number(n))
      return order
  }
  return screen
}
