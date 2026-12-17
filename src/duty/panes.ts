import { people, roles, resources, type Island, type Resource } from '../state.ts'
import { group, esc, button as btn, hint, item, row } from '../ui'
import { portrait } from '../workshop'
import type { Pane } from '../panels'
import { trained, when, spans, type Schedule, type Flow } from './shift.ts'
import type { Book, Order, Receipt } from './ledger.ts'

const back = 'duty:home'
const time = (minutes: number) => (minutes === 1440 ? '一整天' : minutes / 60 + ' 小时')
const interval = (f: Flow) => when(f.from) + ' 至 ' + when(f.to)
const roster = (plan: Schedule) =>
  roles
    .filter((r) => plan.team[r])
    .map((r) => people[r].name)
    .join('、') || '只收码头来货'
const checked = (v: boolean) => (v ? ' checked' : '')
const active = (id: string) => document.querySelector<HTMLInputElement>('#' + id)?.checked === true
export function readPlan(): Schedule {
  const duration = document.querySelector<HTMLSelectElement>('#duty-duration')!
  const keep = document.querySelector<HTMLInputElement>('#duty-keep')!
  return {
    minutes: +duration.value,
    team: { farmer: active('duty-farmer'), miller: active('duty-miller'), baker: active('duty-baker') },
    serve: active('duty-serve'),
    keep: keep.valueAsNumber,
  }
}
export function home(s: Island, plan?: Schedule): Pane {
  const checkedRoles = plan?.team ?? s.work
  return {
    title: '离岛安排',
    back: 'journal',
    body:
      `<label class="field">这次值守多久<select id="duty-duration">${spans.map((n) => '<option value="' + n + '"' + (n === (plan?.minutes ?? 420) ? ' selected' : '') + '>' + time(n) + ' · 到 ' + when(s.seconds + n) + '</option>').join('')}</select></label>` +
      '<h3 class="subtitle">谁来帮忙</h3>' +
      roles
        .map((r) => {
          const ready = trained(s, r)
          const detail = ready
            ? {
                farmer: '麦熟后再等 20 分钟收割',
                miller: '储备上限 12 袋面粉',
                baker: '留两份木材，烤到 36 个面包',
              }[r]
            : { farmer: '请先亲手收一次麦子', miller: '请先修磨坊并磨一次粉', baker: '请先烤一炉面包' }[r]
          return `<label class="check duty-role">${portrait(r)}<span><b>${people[r].name}</b><small>${detail}</small></span><input id="duty-${r}" type="checkbox"${ready ? checked(checkedRoles[r]) : ' disabled'} aria-label="${people[r].name}值守"></label>`
        })
        .join('') +
      `<label class="check"><input type="checkbox" id="duty-serve"${checked(!!plan?.serve)}>给值守居民留饭</label>
    <label class="field">仓库至少保留的面包<input id="duty-keep" type="number" min="0" max="999" inputmode="numeric" value="${plan?.keep ?? 3}"></label>` +
      hint('留饭时，早八点、正午和傍晚六点每人取一个面包。优先保留未交付的面包承诺。') +
      group(btn('duty:history', '往日来信', 'alt'), btn('duty:preview', '预看收支')) +
      hint('使用岛上时间。只安排一次，不改变平日分工。未托付时，关掉游戏仍会暂停。'),
  }
}
function table(f: Flow) {
  const detail = (k: Resource) =>
    `<tr><th scope="row">${item(k)}<span>${resources[k]}</span></th><td>${f.before[k]}</td><td>${f.gained[k] ? '+' + f.gained[k] : '—'}</td><td>${f.spent[k] ? '−' + f.spent[k] : '—'}</td><td>${f.after[k]}</td></tr>`
  return `<table class="duty-stock"><thead><tr><th>物资</th><th>原有</th><th>入库</th><th>用去</th><th>余下</th></tr></thead><tbody>${(Object.keys(resources) as Resource[]).map(detail).join('')}</tbody></table>`
}
export function report(f: Flow, plan: Schedule, preview = false) {
  const notes = [
    f.dry ? '水渠断流，麦田、磨坊和在途粮食都要等修好后才能继续。' : '',
    f.freight ? '有 ' + f.freight + ' 个面包来自已备好材料的运粮队。' : '',
    plan.serve
      ? '居民取用 ' +
        f.meals +
        ' 个面包。' +
        (f.missing ? '还缺 ' + f.missing + ' 份餐点。' : '') +
        (f.reserve === Number.MAX_SAFE_INTEGER
          ? '玉牌有待核对，暂停取餐。'
          : '至少留出 ' + f.reserve + ' 个。')
      : '',
    f.after.bread >= 35 ? '面包架快满了，桂婶会等腾出位置再开炉。' : '',
  ]
  return (
    `<div class="duty-date">${item('scroll')}<div><b>${preview ? '预计值守' : '本次值守'} · ${time(plan.minutes)}</b><small>${interval(f)}</small></div></div>` +
    hint(esc(roster(plan))) +
    table(f) +
    '<article><p>码头和居民共带回 ' +
    f.gained.wood +
    ' 份木材，麦田收了 ' +
    f.gained.wheat +
    ' 捆小麦。磨坊磨出 ' +
    f.gained.flour +
    ' 袋面粉，烤炉做了 ' +
    (f.gained.bread - f.freight) +
    ' 个面包。</p>' +
    notes
      .filter(Boolean)
      .map((t) => '<p>' + t + '</p>')
      .join('') +
    '</article>'
  )
}
export function preview(flow: Flow, plan: Schedule, online: boolean): Pane {
  return {
    title: '出发前的清单',
    back,
    body:
      report(flow, plan, true) +
      hint('确认后暂停本岛并保存安排。下次回岛再决定是否入账。只按本次选定的步数结算，电脑日期不影响物资。') +
      (online ? hint('离岛会断开当前直连，停止中继登记，在线私聊也会结束。') : '') +
      group(btn(back, '再想想', 'alt'), btn('duty:leave', '确认离岛')),
  }
}
export function sleeping(order: Order): Pane {
  return {
    title: '岛屿已休眠',
    body:
      '<div class="duty-letter">' +
      item('mail') +
      '<h3>管家收下了安排</h3></div>' +
      hint(esc(roster(order.plan)) + ' · ' + time(order.plan.minutes)) +
      '<article><p>可以放心关闭游戏了。下次打开时，管家会陪你核对这段岛上时光。也可以现在就回岛查看。</p></article>' +
      btn('duty:return', '回岛看信') +
      hint('没有设备运行时，岛屿不接待访客。'),
  }
}
export function review(order: Order, flow: Flow): Pane {
  return {
    title: '管家来信',
    body:
      report(flow, order.plan) +
      hint('本次仍未入账。核对后可结算一次，也可以原样回岛。不会受理或签收玉牌。') +
      group(btn('duty:cancel', '放弃本次', 'alt'), btn('duty:settle', '确认入账')),
  }
}
export function history(book: Book): Pane {
  return {
    title: '往日来信',
    back,
    body: book.length
      ? [...book]
          .reverse()
          .map(({ order: o, flow }) =>
            row(
              'duty:read:' + o.seq,
              '第 ' + o.seq + ' 封 · ' + (flow ? time(o.plan.minutes) : '已取消'),
              flow ? interval(flow) : '原样回岛，未入账。',
              item('mail'),
            ),
          )
          .join('') + hint('只保留最近 30 封。重读不会再次结算。')
      : hint('还没有来信，先安排一次值守吧。'),
  }
}
export function letter(r: Receipt): Pane {
  return {
    title: r.flow ? '值守已入账' : '已原样回岛',
    back: 'duty:history',
    body:
      (r.flow
        ? report(r.flow, r.order.plan)
        : hint('第 ' + r.order.seq + ' 次值守已取消。仓库和时间保持原样。')) +
      hint('第 ' + r.order.seq + ' 封 · 已核对本机签名和前后记录') +
      group(btn('duty:history', '往日来信', 'alt'), btn('close', '回到岛上')),
  }
}
