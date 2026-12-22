import type { Harbor } from '../net/harbor'
import type { Pane } from '../panels'
import { esc, group, button as btn, hint, item, row } from '../ui'
import { portrait } from '../workshop'
import { bearerActions, inspectChain, labels, numberOf, type Op, type RecordEntry } from '../jade/proof'
import { canCollect, idsFor, related } from './basket'
import { requireShop, tally, type Stall } from './model'

const back = 'shop:home'
const known = (h: Harbor, key: string) => {
  if (key === h.me.key) return '我'
  const person = [...h.chart.members.values()].find((m) => m.key === key)
  return (person ? esc(h.name(person.islandId)) : '岛主') + ' · ' + esc(key.slice(0, 8))
}
const entry = (id: string) => 'shop:ticket:' + id
const sub = (name: string) => '<h3 class="subtitle">' + name + '</h3>'
const commands: Partial<Record<Op, string>> = {
  ask: '向桂婶领取',
  receipt: '确认已收齐',
  pass: '转赠好友',
  accept: '收下转赠',
  refuse: '谢绝转赠',
  dispute: '报告差异',
}
function phase(row: RecordEntry, key: string) {
  const m = row.chain.steps.at(-1)!
  if (row.conflict) return '凭证冲突，暂停办理'
  if (m.op === 'issue') return '待收印'
  if (m.op === 'pass') return m.to === key ? '等你收下' : '等对方收下'
  if (m.op === 'accept' || m.op === 'refuse')
    return (m.op === 'accept' ? m.from : m.to) === key ? '可以领取或转赠' : '已转出'
  if (m.op === 'deliver') return '已交付，等待签收'
  if (m.op === 'done') return '已核销'
  if (m.op === 'receipt') return '已签收，等待桂婶确认'
  if (m.op === 'dispute') return '有争议，保留原件'
  if (m.op === 'correct') return '桂婶已回复，请核对'
  return '正在核对领取请求'
}
const choices = (h: Harbor, omit = '') =>
  h.shop.clients
    .filter((p) => !h.shop.away.has(p.other.key) && p.other.key !== omit)
    .map((p) => `<option value="${p.other.key}">${known(h, p.other.key)}</option>`)
    .join('')
const account = (s: Stall) => {
  const t = tally(s)
  const orders = Object.values(s.orders)
  const delivered = orders.filter((r) => r.chain.steps.some((m) => m.op === 'deliver')).length
  const settled = orders.filter((r) => r.chain.steps.at(-1)?.op === 'done').length
  return (
    `<div class="speech">${portrait('baker')}<p>「架上有 ${s.stock} 个面包，还能分出 ${t.free} 个。」</p></div>` +
    hint(
      '面包（个）· 居民留粮 ' +
        s.keep +
        ' · 履约预留 ' +
        t.reserved +
        ' · 待签收 ' +
        t.pending +
        ' · 已核销 ' +
        t.settled,
    ) +
    (orders.length
      ? hint(
          '麦穗印共 ' +
            orders.length +
            ' 张 · 待签收 ' +
            (delivered - settled) +
            ' 张 · 已核销 ' +
            settled +
            ' 张',
        )
      : '') +
    (t.disputed ? hint('其中 ' + t.disputed + ' 张印有争议，暂停办理。') : '')
  )
}
const total = (rows: RecordEntry[]) => rows.reduce((n, r) => n + r.chain.steps[0].amount, 0)
const lineItems = (rows: RecordEntry[]) =>
  '<article><b>共 ' +
  rows.length +
  ' 张 · ' +
  total(rows) +
  ' 个面包</b>' +
  rows.map(({ chain: c }) => '<p>印号 ' + esc(c.number) + ' · ' + c.steps[0].amount + ' 个</p>').join('') +
  '</article>'
const remarks = (r: RecordEntry) =>
  r.chain.steps
    .filter((m) => m.op === 'correct' || m.op === 'dispute')
    .map(
      (m) =>
        '<article><b>' +
        (m.op === 'correct' ? '桂婶的核对说明' : '持有人报告的差异') +
        '</b><p>' +
        esc(m.text) +
        '</p></article>',
    )
    .join('')
const readyStamps = (h: Harbor) => [...h.shop.stamps.values()].filter((x) => canCollect(x.entry, h.me.key))
function batchActions(h: Harbor) {
  const available = readyStamps(h)
  const stores = new Map(available.map((x) => [x.license.baker, x.license.owner]))
  return [...stores]
    .map(([baker, owner]) => {
      const qty = available.filter((x) => x.license.baker === baker).length
      return qty >= 2
        ? row(
            'shop:pick:' + baker,
            '合领多张麦穗印',
            known(h, owner) + ' 家有 ' + qty + ' 张可选。',
            item('bread'),
          )
        : ''
    })
    .join('')
}
function counter(h: Harbor): Pane {
  const { shop } = h,
    st = shop.stall
  const n = shop.stamps.size
  const stock = st ? tally(st) : undefined
  return {
    title: '桂婶的面包铺',
    back: 'net:chart',
    body:
      (shop.incomplete ? hint('合领清单缺少已核验的原件，已暂停办理该批麦穗印。') : '') +
      (shop.away.size
        ? hint([...shop.away].map((k) => known(h, k)).join('、') + ' 暂离，可以找桂婶领面包。')
        : '') +
      (n
        ? sub('行囊里的麦穗印 · ' + n) +
          batchActions(h) +
          [...shop.stamps]
            .reverse()
            .map(([id, x]) => {
              const group = shop.basket(x)
              if (id !== numberOf(group[0].chain)) return ''
              return row(
                entry(id),
                total(group) + ' 个面包 · ' + phase(group.find((r) => r.conflict) ?? x.entry, h.me.key),
                known(h, x.license.owner) +
                  ' 家的桂婶 · ' +
                  (group.length > 1
                    ? group.length + ' 张合领'
                    : '印号 ' + esc(x.entry.chain.number.slice(0, 8))),
                item('bread'),
              )
            })
            .join('')
        : '') +
      (shop.problem
        ? hint(shop.problem)
        : !st
          ? row('shop:about', '在本岛开店', '让桂婶保管你拨给她的面包，向朋友留印。', portrait('baker'))
          : sub('本岛柜台 · ' + (st.open ? '营业中' : '歇业中')) +
            account(st) +
            row(
              'shop:stock',
              '拨给店铺与留粮',
              '家园仓库可拨 ' + shop.supply + ' 个，店内可收回 ' + stock!.free + ' 个。',
              item('bread'),
            ) +
            row(
              'shop:book',
              '查看铺子流水',
              '共签发 ' + Object.keys(st.orders).length + ' 张麦穗印。',
              item('scroll'),
            ) +
            (st.open
              ? group(btn('shop:issue', '给朋友留印'), btn('shop:pause', '暂时歇业', 'alt')) +
                row('shop:leave', '请桂婶看店', '只接待已经直连的顾客，岛主可暂离。', item('compass'))
              : btn('shop:open', '允许桂婶开店'))) +
      hint('麦穗印由居民独立签发。开店后，桂婶会自动办理持有人提出的领取请求。关店保留原约定和留粮。') +
      btn('net:chart', '去航图找朋友', 'alt'),
  }
}
function book(h: Harbor, st: Stall, away: boolean): Pane {
  return {
    title: away ? '桂婶正在看店' : '铺子流水',
    back: away ? undefined : back,
    body:
      (away
        ? hint('岛主暂离 · 保持页面和直连开启。岛主的私人玉牌等回来后再处理。') + btn('shop:back', '我回来了')
        : '') +
      account(st) +
      hint(
        '累计拨入 ' +
          st.received +
          ' 个，收回 ' +
          st.returned +
          ' 个，已交付 ' +
          tally(st).delivered +
          ' 个。',
      ) +
      sub('桂婶的签发记录') +
      (Object.values(st.orders)
        .reverse()
        .map((r) => {
          const id = numberOf(r.chain)
          if (idsFor(r.chain)[0] !== id) return ''
          const group = related(r.chain, (key) => st.orders[key])
          const last = r.chain.steps.at(-1)!
          const who = last.from === st.license.baker ? last.to : last.from
          const status = group.some((x) => x.conflict)
            ? '有冲突，暂停办理'
            : last.op === 'accept'
              ? '已预留'
              : phase(r, st.license.baker)
          const title = total(group) + ' 个 · ' + status
          const body =
            known(h, who) +
            (group.length > 1
              ? ' · 合领 ' + group.length + ' 张'
              : ' · 印号 ' + esc(r.chain.number.slice(0, 8)))
          return away
            ? '<article><b>' + title + '</b><p>' + body + '</p></article>'
            : row('shop:record:' + id, title, body, item('scroll'))
        })
        .join('') || hint('还没有签发过麦穗印。')) +
      (!away ? hint('本岛桂婶身份指纹') + '<code class="fingerprint">' + st.license.baker + '</code>' : ''),
  }
}
const value = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!.value.trim()
export async function shopAction(h: Harbor, screen: string) {
  const [, op, id, arg, count] = screen.split(':')
  const shop = h.shop
  if (shop.watching && op !== 'back') return 'shop:watch'
  switch (op) {
    case 'create':
      await shop.create()
      return 'shop:stock'
    case 'open':
    case 'pause':
      await shop.open(op === 'open')
      return back
    case 'watch':
      h.watch(true)
      return 'shop:watch'
    case 'back':
      h.watch(false)
      return back
    case 'deposit':
    case 'withdraw':
    case 'keep':
      await shop.move(op, Number(value(op === 'keep' ? 'store-keep' : 'store-count')))
      return 'shop:stock'
    case 'grant': {
      const to = value('shop-client'),
        n = Number(value('shop-amount')),
        qty = Number(value('shop-quantity'))
      shop.checkGrant(to, n, qty)
      if (qty > 1) return 'shop:approve:' + to + ':' + n + ':' + qty
      await shop.grant(to, n)
      return 'shop:book'
    }
    case 'issueMany':
      await shop.grant(id, Number(arg), Number(count))
      return 'shop:book'
    case 'check': {
      const ids = [...document.querySelectorAll<HTMLInputElement>('input[name="collect"]:checked')].map(
        (el) => el.value,
      )
      shop.selection(ids)
      return 'shop:pack:' + ids.join(',')
    }
    case 'collect':
      await shop.collect(id.split(','))
      return entry(id.split(',')[0])
    case 'explain':
      await shop.explain(id, arg, value('shop-detail'))
      return 'shop:record:' + id
    case 'retry':
      shop.resend(id)
      return entry(id)
    case 'confirm': {
      const step = arg as Op
      const text =
        step === 'ask' ? '请依约交付这张印的面包。' : step === 'dispute' ? value('shop-detail') : ''
      await shop.act(id, step, text, step === 'pass' ? value('shop-client') : '')
      return entry(id)
    }
    default:
      return screen
  }
}
export async function shopPane(h: Harbor, screen: string): Promise<Pane> {
  const [, op, id, arg, count] = screen.split(':')
  const shop = h.shop,
    s = shop.stall
  if (shop.watching && s) return book(h, s, true)
  if (op === 'about')
    return {
      title: '请桂婶开店',
      back,
      body:
        '<div class="speech">' +
        portrait('baker') +
        '<p>「你拨给我的面包，我会先给居民留一份，再按印交货。」</p></div>' +
        '<article><p>为本岛桂婶创建独立的本机身份。她只能交付自己签过的麦穗印，不能办理岛主的玉牌。</p><p>先拨货再开店，交付后不重复扣货。顾客自己签收。歇业后仍需为未交付的印留货。</p></article>' +
        btn('shop:create', '创建本岛柜台'),
    }
  if (s && op === 'stock')
    return {
      title: '店铺备货',
      back,
      body:
        account(s) +
        hint('仓库目前可拨给店铺 ' + shop.supply + ' 个，岛主另有承诺的面包会留下。') +
        '<label class="field">本次移交的数量<input type="number" inputmode="numeric" min="1" max="999" id="store-count" value="1"></label>' +
        group(
          btn('shop:deposit', '拨给店里', 'btn', shop.supply > 0),
          btn('shop:withdraw', '收回仓库', 'alt', tally(s).free > 0),
        ) +
        `<label class="field">给居民留几个<input id="store-keep" type="number" min="0" max="999" value="${s.keep}"></label>` +
        btn('shop:keep', '调整留粮', 'alt') +
        btn(back, '回到面包铺'),
    }
  if (s && op === 'book') return book(h, s, false)
  if (s && op === 'record') {
    const r = s.orders[id]
    requireShop(r, '未找到签发记录。')
    const rows = related(r.chain, (key) => s.orders[key])
    const last = r.chain.steps.at(-1)!
    const conflict = rows.some((r) => r.conflict)
    const who = last.from === s.license.baker ? last.to : last.from
    return {
      title: '核对铺子流水',
      back: 'shop:book',
      body:
        hint(
          known(h, who) +
            ' · ' +
            (conflict ? '凭证冲突，暂停办理' : last.op === 'accept' ? '已预留' : phase(r, s.license.baker)),
        ) +
        lineItems(rows) +
        remarks(r) +
        (!conflict && last.op === 'dispute'
          ? hint('请先与持有人核对。桂婶会在这份清单上签名回复，等对方再次确认。不会再次扣货或自动核销。') +
            '<label class="field">核对说明<textarea id="shop-detail" maxlength="240"></textarea></label>' +
            btn('shop:explain:' + id + ':' + last.signature, '请桂婶签名回复')
          : '') +
        sub('办理记录') +
        r.chain.steps
          .map(
            (m) =>
              '<p>' +
              labels[m.op] +
              ' · ' +
              (m.from === s.license.baker ? '桂婶' : known(h, m.from)) +
              '</p>',
          )
          .join('') +
        btn('shop:book', '回到流水', 'alt'),
    }
  }
  if (op === 'pick') {
    const list = readyStamps(h).filter((x) => x.license.baker === id)
    requireShop(list.length >= 2, '这家店的可领取印章不足两张。')
    return {
      title: '合领多张麦穗印',
      back,
      body:
        hint('从 ' + known(h, list[0].license.owner) + ' 家选 2 至 8 张。未勾选的印可以分开领或转赠。') +
        list
          .map(
            ({ entry: { chain: c } }) =>
              '<label class="check"><input type="checkbox" name="collect" value="' +
              numberOf(c) +
              '">' +
              c.steps[0].amount +
              ' 个 · 印号 ' +
              esc(c.number.slice(0, 8)) +
              '</label>',
          )
          .join('') +
        btn('shop:check', '核对合领清单'),
    }
  }
  if (op === 'pack') {
    const { stamps, license } = shop.selection(id.split(','))
    return {
      title: '合领清单',
      back: 'shop:pick:' + license.baker,
      body:
        hint(known(h, license.owner) + ' 家的桂婶') +
        lineItems(stamps.map((x) => x.entry)) +
        hint('确认后这些印会一起交付、签收或报告差异。领取请求发出后不能再转赠。') +
        btn('shop:collect:' + id, '签名并申请合领'),
    }
  }
  if (op === 'approve') {
    shop.checkGrant(id, Number(arg), Number(count))
    return {
      title: '核对签发清单',
      back: 'shop:issue',
      body:
        '<article><b>交给 ' +
        known(h, id) +
        '</b><p>' +
        count +
        ' 张，每张 ' +
        arg +
        ' 个，共预留 ' +
        Number(arg) * Number(count) +
        ' 个面包。</p></article>' +
        hint('每张印都有独立编号，朋友可以分开用，也可以一次领取多张。') +
        btn('shop:issueMany:' + id + ':' + arg + ':' + count, '请桂婶签发这批印'),
    }
  }
  if (s && op === 'leave')
    return {
      title: '暂离柜台',
      back,
      body:
        '<article><p>设备和现有直连需要保持运行。桂婶可以交付自己的麦穗印，接受持有人签收。岛主的玉牌、消息和新访客暂不受理。</p><p>中继登记会停止。请勿关闭游戏或让设备休眠，断开时会暂停接待。</p></article>' +
        group(btn(back, '留在岛上', 'alt'), btn('shop:watch', '请桂婶看店')),
    }
  if (s && op === 'issue') {
    const options = choices(h)
    return {
      title: '给朋友留印',
      back,
      body:
        account(s) +
        (options
          ? `<label class="field">接收人<select id="shop-client">${options}</select></label>
       <label class="field">每张印兑几个面包<input type="number" id="shop-amount" min="1" max="99" value="1"></label>
       <label class="field">签发几张（1 至 8）<input type="number" id="shop-quantity" min="1" max="8" value="1"></label>` +
            hint(
              '签发后逐张留货。朋友可转赠给认识本岛的其他玩家。持有人提出领取后，营业中的桂婶会自动交货。',
            ) +
            btn('shop:grant', '请桂婶签发麦穗印', 'btn', tally(s).free > 0)
          : row('net:chart', '请先直连朋友', '需要双方都支持面包铺。', item('island'))),
    }
  }
  if (op === 'ticket' || op === 'form') {
    const x = shop.stamps.get(id)
    requireShop(x, '找不到这张印。')
    const { entry: r, license: l } = x
    const state = await inspectChain(r.chain)
    const key = h.me.key
    const rows = shop.basket(x)
    const conflict = rows.find((r) => r.conflict)
    const available = conflict ? [] : bearerActions(state, key).filter((a) => commands[a])
    const intro =
      '<div class="speech">' +
      portrait('baker') +
      '<p>「' +
      (rows.length > 1 ? '这份清单共 ' + total(rows) + ' 个面包，请一起核对。' : esc(state.original.text)) +
      '」</p></div>' +
      hint(known(h, l.owner) + ' 家的桂婶 · ' + phase(conflict ?? r, key)) +
      (rows.length > 1 ? lineItems(rows) : hint('印号 ' + esc(r.chain.number))) +
      remarks(r)
    if (op === 'form') {
      const step = arg as Op
      requireShop(available.includes(step), '印章已有新进展，请重新核对。')
      const options = choices(h, l.owner)
      const extra =
        step === 'pass'
          ? options
            ? '请先让朋友登记签发岛主。对方会看到原件和转赠记录。'
            : '请先直连另一位支持面包铺的朋友。'
          : step === 'ask'
            ? '请求会在直连该岛时送达。桂婶开店后会按约定交货，入库后请核对再签收。'
            : step === 'receipt'
              ? '请核对仓库，确认全部收到后再签收。签收后不能再凭此印领取。'
              : step === 'dispute'
                ? '争议期间停止核销，不再次发货。请保留原件并与朋友商议处理。'
                : '请核对转赠的麦穗印和签发岛主。'
      return {
        title: commands[step]!,
        back: entry(id),
        body:
          intro +
          hint(extra) +
          (step === 'pass' && options
            ? '<label class="field">转给谁<select id="shop-client">' + options + '</select></label>'
            : '') +
          (step === 'dispute'
            ? '<label class="field">差异说明<textarea id="shop-detail" maxlength="240"></textarea></label>'
            : '') +
          btn(
            'shop:confirm:' + id + ':' + step,
            step === 'receipt' ? (rows.length > 1 ? '签收整批面包' : '确认签收') : '确认' + commands[step],
            'btn',
            step !== 'pass' || !!options,
          ),
      }
    }
    return {
      title: '麦穗印',
      back,
      body:
        intro +
        (state.phase === 'deliver' ? hint('这次交付的 ' + total(rows) + ' 个面包已入库，请核对仓库。') : '') +
        (available.length
          ? group(
              ...available.map((a, i) => btn('shop:form:' + id + ':' + a, commands[a]!, i ? 'alt' : 'btn')),
            )
          : '') +
        (!conflict && state.last.from === key
          ? btn('shop:retry:' + id, '重传同一份原件', 'alt') + hint('重连会自动补传。')
          : '') +
        sub(rows.length > 1 ? '合领办理记录' : '这张印的来历') +
        r.chain.steps
          .filter((m, i, steps) => rows.length === 1 || i >= steps.findIndex((e) => e.op === 'ask'))
          .map(
            (m) => '<p>' + labels[m.op] + ' · ' + (m.from === l.baker ? '桂婶' : known(h, m.from)) + '</p>',
          )
          .join('') +
        hint('签发人身份指纹') +
        '<code class="fingerprint">' +
        l.baker +
        '</code>',
    }
  }
  return counter(h)
}
