import { button, chip, group, hint, item, row } from './ui'
import { roots, type Island } from './state'
import { cities, plans, freightProblem, trial, type Plan, type City } from './routes'
import type { Pane } from './panels'

function map(route: Plan) {
  const land = plans[route].city === 'market'
  const blocked = route === 'low'
  const path = {
    detour: 'M45 67 Q85 154 205 146 T365 67',
    causeway: 'M45 67 Q210 103 365 67',
    fair: 'M45 67 Q170 -17 365 67',
    low: 'M45 67 Q100 91 183 86',
    bridge: 'M45 67 Q193 104 365 67',
    depot: 'M45 67 Q100 91 183 86 L201 49 L232 76 L365 67',
  }[route]
  const grain = land ? '马车' : '粮船'
  return `<svg class="lake-map" viewBox="0 0 410 174" role="img" aria-label="${grain}从西岸麦田${plans[route].name}，${blocked ? '受阻于低桥' : '抵达东岸水磨坊'}">
  <defs>
    <linearGradient id="water" x2="0" y2="1"><stop stop-color="#579392"/><stop offset="1" stop-color="#a8d9bb"/></linearGradient>
    <g id="pine"><path d="M0 3v8" stroke="#905c38" stroke-width="3"/><path d="M0-15L-7-3h3L-10 6H10L4-3h3Z" fill="#668344" stroke="#45683c"/><path d="M0-14L-6-3h3L-8 5H0Z" fill="#a4ac5b"/></g>
  </defs>
  <path d="M5 76Q22 18 102 24Q173 0 232 21Q335 9 395 49Q432 114 333 143Q217 191 63 143Q5 125 5 76Z" fill="#d5cf86" stroke="#af914f" stroke-width="2"/>
  <path d="M69 74Q94 36 171 46Q300 20 345 75Q314 119 268 112Q198 149 151 118Q83 125 69 74Z" fill="url(#water)" stroke="#fff6ca" stroke-width="5"/>
  <g fill="none" stroke="#faf8cf" stroke-width="2" stroke-linecap="round" opacity=".72"><path d="M128 65q7 3 15 0t14 0M243 99q7 3 15 0t14 0M273 58q6 3 11 0t13 0M147 100h11M232 54h19"/></g>
  <use href="#pine" x="83" y="41"/><use href="#pine" x="101" y="36"/><use href="#pine" x="288" y="137"/><use href="#pine" x="301" y="130"/><use href="#pine" x="326" y="38"/>
  <path d="${path}" fill="none" stroke="${land ? '#ffedbd' : '#e7ffea'}" stroke-width="10"/>
  <path d="${path}" fill="none" stroke="${land ? '#aa4b24' : '#216675'}" stroke-width="4" stroke-dasharray="6 4"/>
  ${!land ? `<path d="M204 40Q${route === 'bridge' ? 162 : 201} 82 204 129" fill="none" stroke="#863e26" stroke-width="13"/><path d="M204 40Q${route === 'bridge' ? 162 : 201} 82 204 129" fill="none" stroke="#f7be68" stroke-width="10" stroke-dasharray="4 1"/>` : ''}
  <g fill="#ffc560" stroke="#824226" stroke-width="2">
  <circle cx="45" cy="67" r="12"/><path d="M355 77V54H375V77Z M348 54L365 39L382 54Z"/>
  ${blocked ? '<circle cx="181" cy="84" r="12" fill="#ac3e28"/><path stroke="white" stroke-width="3" d="M175 78l12 12m0 -12l-12 12"/>' : ''}
  </g>
  <g text-anchor="middle" font-weight="bold" font-size="15" stroke="#fff0cc" stroke-width="4" paint-order="stroke" fill="#532f1e"><text x="43" y="101">麦田</text><text x="365" y="101">磨坊</text>
  <text x="205" y="${land ? 71 : 32}">${plans[route].name}</text>
  </g></svg>`
}

export function planning(s: Island, key: Plan): Pane {
  const route = plans[key]
  const city = route.city
  const { arrivals, duration, today } = trial(key)
  const reason = freightProblem(s, key)
  const choices = (Object.keys(plans) as Plan[]).filter((k) => plans[k].city === city)
  const cost = s.roads.includes(key) ? 0 : route.cost
  const times = arrivals
    .map(
      (t) =>
        (t >= 1440 ? '次日 ' : '') +
        String(8 + Math.floor((t % 1440) / 60)).padStart(2, '0') +
        ':' +
        String(t % 60).padStart(2, '0'),
    )
    .join(' · ')
  return {
    title: '水域岛 · 运粮图',
    back: 'tree',
    wide: true,
    body:
      group(
        ...(['market', 'canal'] as City[]).map((c) =>
          button(
            'plan:' + (c === 'market' ? 'detour' : 'low'),
            cities[c],
            c === city ? 'tab selected' : 'tab',
          ),
        ),
      ) +
      '<div class="atlas"><div>' +
      map(key) +
      hint('同一片湖 · 08:00 出发 · 3 趟各运 2 捆小麦') +
      '<div class="road-options">' +
      choices.map((k) => button('plan:' + k, plans[k].name, k === key ? 'chosen' : '')).join('') +
      '</div>' +
      '</div><div class="trial"><h3>' +
      route.name +
      ' · ' +
      (duration ? '当日出炉 ' + today + ' 个' : '满载受阻') +
      '</h3><p>' +
      route.detail +
      '</p>' +
      (times
        ? '<small>到货　' + times + '<br>每批磨粉、烘焙共 8 分钟。全程 ' + duration + ' 分钟。</small>'
        : '<small>没有小麦到达磨坊，试试另外两条路线。</small>') +
      '<p>' +
      (s.roads.includes(key) ? '道路已建成' : cost ? '修建一次需 ' + cost + ' 份木材' : '') +
      '</p>' +
      (s.dispatch
        ? shipmentStatus(s)
        : button(
            'sendGrain:' + key,
            reason || '实际发运　' + chip('wheat', 6) + chip('wood', 3 + cost),
            'btn',
            !reason,
          )) +
      '</div></div>' +
      hint('试算不扣库存。实际发运会预留 3 份薪柴，分三炉入库，共得 6 个面包。') +
      hint(
        '已送达　坊市 ' + s.delivered.market + ' 批 · 湖城 ' + s.delivered.canal + ' 批　｜　出航泊位 6 个',
      ),
  }
}
function shipmentStatus(s: Island) {
  const run = s.dispatch!
  const next = trial(run.plan).baked[run.baked]
  const status =
    s.drySince !== null
      ? '缺水暂停，去修渠'
      : '下一炉还有 ' + Math.ceil(next - (s.seconds - run.start)) + ' 分钟'
  return row(
    s.drySince !== null ? 'canal' : 'plan:' + run.plan,
    plans[run.plan].name + ' · 已出炉 ' + run.baked + ' / 3',
    status,
    item('bread'),
  )
}
export function treePane(s: Island): Pane {
  return {
    title: '世界树',
    body:
      (s.dispatch
        ? shipmentStatus(s)
        : row('plan:detour', '水域岛运粮图', '试走长安坊市和墨西哥谷地湖城的运粮路。', item('wheat'))) +
      row(
        'canal',
        '引水渠',
        s.drySince === null ? '溪水流向麦田和水磨坊。' : '缺水停工 · 前往修复',
        item('build'),
      ) +
      '<h3 class="subtitle">让树根伸向远方</h3>' +
      hint('每次扩张多一处空地。两地都能开拓，出航泊位仍为六个。') +
      Object.entries(roots)
        .map(([id, d]) => {
          const built = s.roots.some((r) => r === id)
          return button(
            built ? 'build' : 'expand:' + id,
            item(id === 'lake' ? 'wheat' : 'wood') +
              '<span class="grow"><b>' +
              d.name +
              '</b><small>' +
              d.gift +
              '</small></span>' +
              (built ? '<span class="tag">去营造</span>' : chip('wood', d.cost)),
            'row',
            built || s.stock.wood >= d.cost,
          )
        })
        .join('') +
      hint('现有木材 ' + s.stock.wood + ' 份 · 点地名开拓') +
      button('write', '把这一刻写下来', 'alt'),
  }
}
export function canalPane(s: Island): Pane {
  const dry = s.drySince !== null
  return {
    title: '山溪引水渠',
    back: 'tree',
    body:
      '<article><h3>' +
      (dry ? '水渠断流' : '渠水清澈') +
      '</h3><p>' +
      (dry
        ? '麦田缺水，水磨停转。修好后会从停下的进度继续。'
        : '关闭水渠可以检修堤岸。断流期间，麦田、研磨和运粮暂停，烘焙坊仍可用存粮开工。') +
      '</p></article>' +
      hint('缺水时，开启自主劳作的农人或磨坊师会改去拾柴，每小时合计带回 1 份木材。') +
      (dry
        ? button(
            'water:fix',
            s.stock.wood ? '修复水渠　' + chip('wood', 1) : '木材不足，等待补给',
            'btn',
            s.stock.wood >= 1,
          )
        : button('water:stop', '截断水渠 · 修复需 1 份木材', 'alt')) +
      group(button('field', '看麦田', 'alt'), button('mill', '看磨坊', 'alt')),
  }
}
