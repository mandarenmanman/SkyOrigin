import { chip, button as btn, icon, item, row, hint } from './ui'
import { people, resources, untilRipe, growTime, type Role, type Island, type Resource } from './state'
import type { Pane } from './panels'

export const portrait = (r: Role) => `<span class="portrait ${r}" aria-hidden="true"></span>`
export const toggle = (id: string, name: string, description: string, picture: string, active: boolean) =>
  `<button class="row" role="switch" aria-checked="${active}" data-do="${id}">
  ${picture}<span class="grow"><b>${name}</b>${description ? '<small>' + description + '</small>' : ''}</span>
  <span class="switch" aria-hidden="true"></span></button>`
export function workSwitch(s: Island, r: Role, detail = false) {
  const active = { farmer: s.harvestedAt >= 0, miller: s.milled > 0, baker: s.made > 0 }[r]
  const note = {
    farmer: '麦熟后若过了 20 分钟还没收，艾米会来帮忙。',
    miller: '每 36 分钟检查一次，最多储备 12 袋面粉。',
    baker: '每 48 分钟检查一次，至少留 2 份木材。',
  }[r]
  return toggle(
    'toggle:' + r,
    people[r].name + ' · 自主劳作',
    active ? note : '亲手完成第一次' + { farmer: '收割', miller: '研磨', baker: '烘焙' }[r] + '后生效',
    detail ? icon('clock') : portrait(r),
    s.work[r],
  )
}
export function warehouse(s: Island): Pane {
  const sources: Record<Resource, [string, string]> = {
    wood: ['dock', '云港 · 每小时补给 ' + (s.roots.includes('ridge') ? 4 : 3) + ' 份'],
    wheat: ['field', '麦田 · 收割后送去研磨'],
    flour: ['mill', '水磨坊 · 磨成面粉'],
    bread: ['oven', '烘焙坊 · 岛民的口粮'],
  }
  const bins = (Object.keys(sources) as Resource[]).map((k) => {
    const [id, usage] = sources[k]
    return btn(
      id,
      `${item(k)}<span><b>${resources[k]}</b><strong>${s.stock[k]}</strong></span><small>${usage}</small>`,
      'bin',
    )
  })
  return {
    title: '岛上仓库',
    body:
      `<div class="bins">${bins.join('')}</div>` +
      hint('轻点物资，前往它的产地。') +
      (s.stall && Number.isSafeInteger(s.stall.stock) && s.stall.stock >= 0
        ? row('shop:home', '面包铺另存 ' + s.stall.stock + ' 个', '查看居民留粮和履约预留。', item('bread'))
        : ''),
  }
}
function quantity(s: Island, k: Resource, n: number, output = false) {
  const low = !output && s.stock[k] < n
  return `<div class="ingredient${low ? ' shortage' : ''}">${chip(k, n)}<b>${resources[k]}</b><small>库存 ${s.stock[k]}</small></div>`
}
export function workshop(view: string, s: Island): Pane {
  const stock = s.stock
  const work = (id: string, label: string, yes: boolean, fail: string) =>
    yes ? btn('job:' + id, label) : btn('bag', fail + ' · 查看仓库', 'alt')
  const recipe = (...parts: string[]) => '<div class="process">' + parts.join('') + '</div>'
  if (s.drySince !== null && (view === 'field' || view === 'mill')) {
    return {
      title: view === 'field' ? '岛西 · 麦田' : '岛东 · 水磨坊',
      body:
        '<h3>缺水停工</h3><p>引水渠断流了。修好水渠，麦田和磨坊才能继续作业。</p>' +
        workSwitch(s, view === 'field' ? 'farmer' : 'miller') +
        btn('canal', '检查引水渠'),
    }
  }
  if (view === 'field') {
    const crop = s.roots.includes('lake') ? 8 : 6
    const wait = Math.ceil(untilRipe(s))
    return {
      title: '岛西 · 麦田',
      body:
        `<div class="lead">${item('wheat')}<div><h3>${wait ? '麦苗正在生长' : '麦穗金黄，正好收割'}</h3>
        <p>${wait ? '回到岛上，再过 ' + wait + ' 分钟就能收割。' : '每次收获 ' + crop + ' 捆小麦，55 分钟后再次成熟。'}</p>
        <progress max="${growTime}" value="${growTime - wait}" aria-label="麦田生长进度"></progress>
      </div></div>` +
        workSwitch(s, 'farmer') +
        btn('job:field', wait ? '等待成熟' : '收获小麦　+' + crop, 'btn', !wait) +
        row('canal', '引水渠', '水量充足', item('build')),
    }
  }
  if (view === 'mill') {
    return {
      title: '岛东 · 水磨坊',
      body: s.repaired
        ? recipe(quantity(s, 'wheat', 2), icon('arrow'), quantity(s, 'flour', 1, true)) +
          workSwitch(s, 'miller') +
          work('mill', '研磨一袋面粉', stock.wheat >= 2, '小麦不足')
        : `<div class="speech">${portrait('miller')}<div><h3>阿砚</h3><p>水车的轮轴松了。换根结实的木轴，石磨就能转起来了！</p></div></div>` +
          row('bag', '修复需要 4 份木材', '仓库现有 ' + stock.wood + ' 份', item('wood')) +
          work('repair', '修复水磨坊', stock.wood >= 4, '木材不足'),
    }
  }
  return {
    title: '麦田边 · 烘焙坊',
    body:
      recipe(
        quantity(s, 'flour', 1),
        icon('plus'),
        quantity(s, 'wood', 1),
        icon('arrow'),
        quantity(s, 'bread', 2, true),
      ) +
      workSwitch(s, 'baker') +
      work('oven', '点火烘焙　+2', stock.wood >= 1 && stock.flour >= 1, '材料不足') +
      row('shop:home', '桂婶的面包铺', '拨出面包、留粮或向朋友签发麦穗印。', portrait('baker')),
  }
}
