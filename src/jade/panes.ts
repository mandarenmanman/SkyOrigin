import { title as safeTitle, prose } from '../port/reading'
import type { Island } from '../state'
import type { Pane } from '../panels'
import { button as btn, row, group, hint, esc, item } from '../ui'
import type { Harbor } from '../net/harbor'
import { labels, inspectChain, bearerActions, numberOf, type Chain, type Op } from './proof'
import { shareReceipt } from './receipts'
const list = 'jade:list'
const card = (id: string) => 'jade:entry:' + id
const field = (label: string, n: number, placeholder = '') =>
  '<label class="field">' +
  label +
  '<textarea id="jadeText" maxlength="' +
  n +
  '" placeholder="' +
  placeholder +
  '"></textarea></label>'
const keyName = (h: Harbor, key: string) => {
  const member = [...h.chart.members.values()].find((m) => m.key === key)
  const name = key === h.me.key ? '我' : member ? esc(h.name(member.islandId)) : '其他持有人'
  return name + ' · ' + esc(key.slice(0, 7)) + '…'
}
const phase: Record<Op, string> = {
  issue: '待送达',
  accept: '已收牌 · 有效',
  pass: '等待接收转赠',
  refuse: '已拒收 · 仍归原持有人',
  ask: '等待核对',
  challenge: '核对中',
  request: '等待受理',
  start: '办理中',
  decline: '未受理 · 仍有效',
  deliver: '待签收',
  dispute: '有争议',
  correct: '待重新核对',
  receipt: '已签收 · 等待送达',
  done: '已兑现 · 玉牌作废',
}
const actions: Record<Op, string> = {
  ...labels,
  accept: '接受转赠',
  pass: '转赠朋友',
  ask: '申请兑现',
  start: '接下委托',
  deliver: '交付成果',
  decline: '暂不受理',
  dispute: '提出异议',
  correct: '补交或说明',
  receipt: '确认签收',
}
const attachment = (chain: Chain, label: string) =>
  '<a class="alt" download="jade-' +
  chain.number +
  '.json" href="data:application/json;charset=utf-8,' +
  encodeURIComponent(JSON.stringify(chain)) +
  '">' +
  label +
  '</a>'
const original = (c: Chain) =>
  '<blockquote>' +
  prose(c.steps[0].text, c.steps[0].from) +
  (c.steps[0].amount ? '<br>约定交付 ' + c.steps[0].amount + ' 个面包' : '') +
  '</blockquote>'
function statusLine(c: Chain, key: string) {
  const last = c.steps.at(-1)!
  if (last.op === 'accept' && last.to === key && c.issuer !== key) return '已转出 · 留存凭证'
  if (last.op === 'refuse' && last.from === key) return '已婉拒转赠'
  return phase[last.op]
}
function summary(
  h: Harbor,
  issuer: string,
  holder: string,
  number: string,
  delivery?: Chain['steps'][number] | null,
) {
  const identity = (label: string, k: string) =>
    '<p>' + label + ' · ' + keyName(h, k) + '</p><code class="fingerprint">' + esc(k) + '</code>'
  return (
    hint('玉牌编号 ' + esc(number) + ' · 双方签名确认核销') +
    identity('签发人', issuer) +
    identity('签收人', holder) +
    (delivery
      ? '<h3>' +
        labels[delivery.op] +
        (delivery.amount ? ' · 面包 ' + delivery.amount + ' 个' : '') +
        '</h3>' +
        '<p class="prose">' +
        prose(delivery.text, delivery.from) +
        '</p>'
      : hint('只含签收与核销凭证，不能据此判断交付内容或数量。')) +
    hint('不含原始承诺、转赠经历、求助和异议正文。此凭证不赋予领取物资的权利。')
  )
}
const inbox = 'jade:inbox'
function received(h: Harbor): Pane {
  const rows = [...h.receipts.letters.values()]
    .reverse()
    .map((m) =>
      row(
        'jade:proof:' + m.signature,
        keyName(h, m.from) + ' 分享的收据',
        '编号 ' + esc(m.number.slice(0, 8)) + ' · ' + (m.delivery ? '含交付原文' : '仅签收凭证'),
        item('scroll'),
      ),
    )
    .join('')
  return {
    title: '好友收据',
    back: list,
    body:
      hint('分享仅供本人参考，不产生信用分。最多保留 64 份，满后不再接收。') +
      (rows || hint('暂无好友分享。')),
  }
}
function wallet(h: Harbor): Pane {
  const mine = [...h.jade.valid]
    .reverse()
    .map((id) => {
      const e = h.jade.get(id)!,
        c = e.chain
      const status = e.conflict ? '凭证冲突 · 已暂停' : statusLine(c, h.me.key)
      return row(
        card(id),
        safeTitle(c.steps[0].text.slice(0, 38), c.steps[0].from),
        (c.issuer === h.me.key ? '我签发的' : '收到的') + ' · ' + status,
        item('jade'),
      )
    })
    .join('')
  const give = [...h.peers.values()]
    .filter((p) => p.link.features.includes('jade/1'))
    .map((p) =>
      row(
        'jade:issue:' + p.other.islandId,
        '给 ' + esc(h.name(p.other.islandId)) + ' 留牌',
        '签发前可查看收牌人和原话。',
        item('mail'),
      ),
    )
    .join('')
  return {
    title: '我的玉牌',
    back: 'dock',
    body:
      hint('玉牌只在当前世界内有效。剧情中的玉牌另存于《两只碗》。') +
      row(inbox, '好友收据 · ' + h.receipts.letters.size, '朋友私下分享的履约记录', item('scroll')) +
      (mine || hint('还没有玉牌。拜访朋友时，可以在书架旁自愿留一块。')) +
      (give || btn('net:chart', '去航图找朋友', 'alt')),
  }
}
export async function jadePane(h: Harbor, s: Island, screen: string): Promise<[string, Pane]> {
  const [, action, id, step] = screen.split(':')
  const key = h.me.key,
    op = step as Op
  if (action === 'inbox' || action === 'proof' || action === 'ignore') {
    if (action === 'ignore') await h.receipts.dismiss(id)
    const m = h.receipts.letters.get(id)
    if (!m || action !== 'proof') return [inbox, received(h)]
    return [
      screen,
      {
        title: '收据 · 已验签',
        back: inbox,
        body:
          hint('由 ' + keyName(h, m.from) + ' 私下分享') +
          summary(h, m.issuer, m.receipt.from, m.number, m.delivery) +
          btn('jade:ignore:' + id, '忽略并移除', 'alt'),
      },
    ]
  }
  if (action === 'issue' || action === 'send') {
    const target = h.chart.members.get(id)
    const online = h.peers.get(id)?.link.features.includes('jade/1')
    if (
      !target ||
      h.logbook.blocked.has(target.key) ||
      target.key === key ||
      !(online ?? h.chart.cards.get(id)?.services.includes('jade/1'))
    )
      throw new Error('尚未确认收牌人支持玉牌。')
    if (action === 'issue')
      return [
        screen,
        {
          title: '亲手留牌',
          back: list,
          body:
            '<h3>收牌人 · ' +
            esc(h.name(id)) +
            '</h3><code class="fingerprint">' +
            esc(target.key) +
            '</code>' +
            hint(online ? '签名后私下送给这位岛主。' : '对方离线，先留在本机，双方下次直连时再送达。') +
            field('承诺原文', 240, '例如，我愿意为你写一页家乡菜。') +
            '<label class="field">另附面包数量（0 为只办事）<input id="loaves" type="number" value="0" min="0" max="99"></label>' +
            hint('不扣邀请名额。签发不会创造或预留物资，交付时按约定扣库存。仅供游戏试验。') +
            btn('jade:send:' + id, '确认署名留牌'),
        },
      ]
    const text = document.querySelector<HTMLTextAreaElement>('#jadeText')!.value.trim()
    const amount = document.querySelector<HTMLInputElement>('#loaves')!.valueAsNumber
    const ref = await h.jade.give(target.key, text, amount)
    return jadePane(h, s, card(ref))
  }
  const e = h.jade.get(id)
  if (!e) return [list, wallet(h)]
  const c = e.chain
  const state = await inspectChain(c)
  const mine = state.last.from === key
  const sharable = !e.conflict && state.phase === 'done' && [state.holder, state.issuer].includes(key)
  if (['share', 'preview', 'post'].includes(action)) {
    if (!sharable) throw new Error('只可分享自己参与的已核销收据。')
    const choices = [...h.peers.values()].filter(
      (p) =>
        p.link.active &&
        p.link.features.includes('receipt/1') &&
        ![state.holder, state.issuer].includes(p.other.key),
    )
    const target = choices.find((p) => p.other.islandId === step)
    if (action === 'share')
      return [
        screen,
        {
          title: '分享给一位好友',
          back: card(id),
          body:
            hint('先选择一位在线好友，下一步核对实际分享的内容。') +
            (choices
              .map((p) =>
                row(
                  'jade:preview:' + id + ':' + p.other.islandId,
                  esc(h.name(p.other.islandId)),
                  keyName(h, p.other.key),
                  item('mail'),
                ),
              )
              .join('') || hint('请先直连一位支持收据分享的其他好友。')),
        },
      ]
    if (!target) throw new Error('好友已离线，请重新连接后再分享。')
    const full = screen.split(':')[4] === 'full'
    if (action === 'post') {
      const message = await shareReceipt(e, h.me, target.other.key, full)
      if (h.jade.get(id) !== e || !target.link.send(message)) throw new Error('记录有变或好友离线，未发出。')
      return [
        card(id),
        {
          title: '已发出收据',
          back: card(id),
          body:
            hint('已通过直连发给 ' + keyName(h, target.other.key) + '。发送不代表对方已保存。') +
            btn(card(id), '返回玉牌'),
        },
      ]
    }
    const suffix = id + ':' + step
    return [
      screen,
      {
        title: '核对分享内容',
        back: 'jade:share:' + id,
        body:
          '<h3>仅发给 ' +
          keyName(h, target.other.key) +
          '</h3><code class="fingerprint">' +
          esc(target.other.key) +
          '</code>' +
          summary(h, c.issuer, state.holder, c.number, full ? c.steps.at(-3) : null) +
          btn(
            'jade:preview:' + suffix + (full ? '' : ':full'),
            full ? '隐藏交付原文' : '附上签收对应的交付原文',
            'alt',
          ) +
          hint('收件人可以另存或再次展示。请先征得相关当事人的同意。') +
          btn('jade:post:' + suffix + (full ? ':full' : ''), '确认私下发送'),
      },
    ]
  }
  const permitted = e.conflict
    ? []
    : bearerActions(state, key).filter((op) => !['challenge', 'request', 'done'].includes(op))
  if (action === 'retry') h.jade.resend(id)
  if (action === 'form' || action === 'submit') {
    if (!permitted.includes(op)) throw new Error('状态已经改变，请重新核对这块玉牌。')
    const contacts = [...h.peers.values()].filter(
      (p) => p.link.features.includes('jade/1') && p.other.key !== c.issuer,
    )
    const needsText = ['ask', 'decline', 'deliver', 'correct', 'dispute'].includes(op)
    if (action === 'submit') {
      const text = document.querySelector<HTMLTextAreaElement>('#jadeText')?.value.trim() ?? ''
      const who = document.querySelector<HTMLSelectElement>('#newHolder')?.value ?? ''
      if (needsText && !text) throw new Error('请先写清内容。')
      await h.jade.step(id, op, text, who)
      return jadePane(h, s, card(id))
    }
    const recent = [...c.steps].reverse().find((s) => s.text)
    return [
      screen,
      {
        title: actions[op],
        back: card(id),
        body:
          original(c) +
          (recent && recent !== state.original
            ? '<p class="prose">' + prose(recent.text, recent.from) + '</p>'
            : '') +
          hint('签发人 ' + keyName(h, c.issuer) + '　持有人 ' + keyName(h, state.holder)) +
          (op === 'pass'
            ? contacts.length
              ? '<label class="field">受让人<select id="newHolder">' +
                contacts
                  .map((p) => '<option value="' + p.other.key + '">' + keyName(h, p.other.key) + '</option>')
                  .join('') +
                '</select></label>' +
                hint('转赠时会把原件及全部经手和求助记录交给对方。对方拒收后，你可继续持有。')
              : hint('请先直连一位支持玉牌的其他朋友。')
            : '') +
          (needsText
            ? field(
                (
                  {
                    ask: '希望对方做什么',
                    decline: '未受理的原因',
                    deliver: '实际交付内容',
                    correct: '补充交付或说明',
                    dispute: '有哪些不符',
                  } as Partial<Record<Op, string>>
                )[op]!,
                ['deliver', 'correct'].includes(op) ? 1800 : 240,
              )
            : '') +
          (op === 'deliver' && state.original.amount
            ? hint('本次扣除 ' + state.original.amount + ' 个面包，库存 ' + s.stock.bread + ' 个。')
            : '') +
          (op === 'correct' ? hint('本次仅补交文字，不再次扣货。') : '') +
          (op === 'receipt' ? hint('仅在实际内容与约定相符时签收。签收后这份承诺即告完成。') : '') +
          btn(
            'jade:submit:' + id + ':' + op,
            '确认' + actions[op],
            'btn',
            op !== 'pass' || contacts.length > 0,
          ),
      },
    ]
  }
  const journal = c.steps
    .map(
      (st) =>
        '<details class="copied"><summary>' +
        labels[st.op] +
        ' · ' +
        keyName(h, st.from) +
        '</summary>' +
        '<p class="prose">' +
        prose(st.text, st.from) +
        '</p><small>交给 ' +
        keyName(h, st.to) +
        (st.amount ? ' · 面包 ' + st.amount : '') +
        '</small></details>',
    )
    .join('')
  const recent = [...c.steps].reverse().find((st) => st.text)
  return [
    card(id),
    {
      title: '玉牌 · ' + id.split('.')[1].slice(0, 6),
      back: list,
      body:
        '<h3>' +
        (e.conflict ? '发现冲突，暂停履约' : statusLine(c, key)) +
        '</h3>' +
        original(c) +
        hint('签发人 ' + keyName(h, c.issuer) + '<br>当前持有人 ' + keyName(h, state.holder)) +
        (recent && recent !== state.original
          ? '<p class="prose">' + labels[recent.op] + ' · ' + prose(recent.text, recent.from) + '</p>'
          : '') +
        (permitted.length
          ? group(
              ...permitted.map((op, i) => btn('jade:form:' + id + ':' + op, actions[op], i ? 'alt' : 'btn')),
            )
          : '') +
        (sharable ? btn('jade:share:' + id, '私下分享收据', 'alt') : '') +
        (sharable && key === state.issuer
          ? row('manuscript:' + id, '整理成书稿', '只带入自己交付的文字，保存时默认私藏。', item('pen'))
          : '') +
        (mine && !e.conflict && state.phase !== 'done'
          ? btn('jade:retry:' + id, '重传原凭证', 'alt') + hint('重连后也会自动补传，重传不重复扣货。')
          : '') +
        '<h3 class="subtitle">往来记录</h3>' +
        journal +
        hint('导出含双方原话、转赠与签名。请自行保管。') +
        group(attachment(c, '保存凭证'), e.conflict ? attachment(e.conflict, '保存冲突原件') : '') +
        '<small>编号 ' +
        esc(numberOf(c)) +
        '</small>',
    },
  ]
}
