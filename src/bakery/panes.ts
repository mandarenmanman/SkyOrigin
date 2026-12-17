import type { Pane } from '../panels'
import { portrait } from '../workshop'
import { button as btn, esc, group, hint, item, row } from '../ui'
import { record } from '../net/vault'
import { worldId } from '../net/protocol'
import {
  advanceBakery,
  choices,
  events,
  reconcile,
  replay,
  setup,
  type Account,
  type Game,
  type Action,
  type Journal,
} from './ledger'

const page = 'bakery:open'
const minutes = (n: number) =>
  String(Math.floor(n / 60)).padStart(2, '0') + ':' + String(n % 60).padStart(2, '0')
const number = (n: number) => String(n).padStart(2, '0')
const dialogue: Record<Action | 'begin', string> = {
  begin: '你安心出门吧。修炉子的木匠收了八张麦穗印，又转给船夫五张。我给每张留一篮，十个面包。',
  bake2: '麦香飘到码头了。木匠带来了头三张，来核对印号吧。',
  B01: '三篮面包都搬上车了。先等木匠清点，没签收的印不能划掉。',
  signB: '木匠说数量正好。还有五篮是船夫的，先把街坊的午饭分了。',
  lunch: '船头那人挥了挥手。潮水涨得快，他今天来得及搬走五篮吗？',
  C01: '五篮都离了架，船却驶进了雾里。收据一时没带回来。',
  signC: '船夫靠了岸，带回签收的五张印。修烤炉的人情还清啦。',
  wait: '船夫还没靠岸。先收好那张交付单，别再发一回货。',
  dispute: '船夫说有一篮少了一个。我留下交付单和他的异议，等见面再核对。',
  note: '船夫捎话说明日再来。五篮还在店里，一只也不能挪用。',
  bake3: '第三炉也好了。我把账本合上，等你回来从这里接着算。',
  supper: '日头偏西，晚些回家的街坊也吃上了。听，云港的钟响了。',
  home: '回来啦！账本在这儿。看看架上还有多少，哪些还得替客人留着。',
}
const steps: Record<Action, string> = {
  bake2: '开炉烤二十个',
  B01: '交给木匠三篮',
  signB: '木匠签收三篮',
  lunch: '分午饭',
  C01: '船夫领走五篮',
  note: '只留下口信',
  signC: '船夫带回签收单',
  wait: '继续失联',
  dispute: '报告少货',
  bake3: '烤三炉并留存快照',
  supper: '从快照补算居民用餐',
  home: '回岛查看日报',
}
function stamp(n: number, a: Account) {
  const closed = n <= a.settled
  const status = closed ? '核销' : n <= a.delivered / 10 ? (a.disputed ? '异议' : '待签') : '预留'
  const kind = closed ? 'settled' : n <= a.delivered / 10 ? 'awaiting' : 'reserved'
  return '<div class="stamp ' + kind + '"><b>' + number(n) + '</b><small>' + status + '</small></div>'
}
function ledger(log: Journal, a: Account, checked: boolean): Pane {
  const ready = a.phase === 'home'
  const end = a.pending
    ? '船夫的五张印仍在等签收，不能再次发货。'
    : a.disputed
      ? '船夫对五篮面包提出异议，双方留证，暂不核销。'
      : a.reserved
        ? '船夫只留言，五篮仍替他保留。'
        : '木匠与船夫都签了收据，八张麦穗印全部核销。'
  const message = ready ? end : dialogue[a.phase]
  const next = choices(a).map((op, i) =>
    btn('bakery:act:' + op, minutes(events[op][0]) + '　' + steps[op], i ? 'alt' : 'btn'),
  )
  const fact = (title: string, n: number) =>
    '<div><strong>' + n + '</strong><small>' + title + '</small></div>'
  return {
    title: ready ? '面包铺 · 离岛七小时' : '面包师的八张信物',
    back: 'journal',
    body:
      '<div class="speech">' +
      portrait('baker') +
      '<div><h3>' +
      minutes(a.at) +
      '　桂婶的面包铺</h3><p>' +
      message +
      '</p></div></div>' +
      '<div class="bakery-counts">' +
      fact('架上面包', a.bread) +
      fact('留给客人', a.reserved) +
      fact('口粮', 20) +
      fact('可分配', a.bread - a.reserved - 20) +
      '</div>' +
      '<div class="stamps">' +
      Array.from({ length: 8 }, (_, i) => stamp(i + 1, a)).join('') +
      '</div>' +
      hint('木匠 01～03　船夫 04～08 · 每印一篮，十个面包') +
      (ready
        ? '<div class="knock">开店 100 ＋ 出炉 ' +
          a.made +
          ' ＝ 在架 ' +
          a.bread +
          ' ＋ 居民 ' +
          a.eaten +
          ' ＋ 交付 ' +
          a.delivered +
          '<br>五炉用去面粉 ' +
          (10 - a.flour) +
          ' 袋、薪柴 ' +
          (5 - a.wood) +
          ' 捆。</div>'
        : '') +
      (next.length ? '<div class="bakery-actions">' + next.join('') + '</div>' : '') +
      (log.checkpoint && !checked ? btn('bakery:check', '重放交付与回执，核对快照', 'alt') : '') +
      (checked ? hint('核对通过 · 从 08:00 重放、从 10:30 接续、重复投递批次和回执，账目一致。') : '') +
      row(
        'bakery:book',
        '查阅演练账本',
        '已核销 ' + a.settled + ' 张　待签收 ' + a.pending + ' 张　异议 ' + a.disputed + ' 张',
        item('scroll'),
      ) +
      hint('仅限本机故事演练。三位角色独立签名，进度单独保存，不影响本岛与联机交易。') +
      (ready ? btn('bakery:restart', '另试一种结局', 'alt') : ''),
  }
}
async function book(log: Journal): Promise<Pane> {
  const { history } = await replay(log)
  const totals = history
    .slice()
    .reverse()
    .map((a) => {
      const e = log.entries[a.n - 1]
      return (
        '<details class="copied"><summary>' +
        minutes(a.at) +
        '　' +
        (e ? events[e.action][1] : '岛主出发') +
        '</summary>' +
        '<p>在架 ' +
        a.bread +
        ' 个 · 预留 ' +
        a.reserved +
        ' 个 · 待签 ' +
        a.pending +
        ' 张 · 核销 ' +
        a.settled +
        ' 张 · 异议 ' +
        a.disputed +
        ' 张</p>' +
        (e?.batch
          ? '<p>批次 ' +
            e.batch +
            '　印号 ' +
            e.tickets.map(number).join('、') +
            '　共 ' +
            e.quantity +
            ' 个</p>'
          : '') +
        (e
          ? '<small>演练签名已核对 · ' +
            { baker: '桂婶', carpenter: '木匠', boat: '船夫' }[events[e.action][2]] +
            '</small>' +
            '<code class="fingerprint">' +
            esc(e.signature) +
            '</code>'
          : '') +
        '</details>'
      )
    })
    .join('')
  return {
    title: '面包铺账本',
    back: page,
    body:
      hint('展开各项查看批次、库存和签名。') + totals + hint('面包师、木匠和船夫的演练密钥只用于这个故事。'),
  }
}

export class Bakery {
  private current?: Game
  async act(island: string, action: string): Promise<Pane> {
    const key = 'bakery:' + worldId + ':' + island
    const [, op, kind] = action.split(':')
    if (!this.current || op === 'open') {
      this.current = await record<Game>(key)
      if (!this.current) {
        const first = await setup()
        this.current = (await record<Game>(key, (previous) => previous ?? first))!
      }
    }
    const game = this.current
    if (op === 'book') return book(game.log)
    if (op === 'restart')
      return {
        title: '重开面包铺演练',
        back: page,
        body:
          hint('重开将替换本轮故事账本。家园、玉牌和其他存档保持原样。') +
          group(btn(page, '保留本轮', 'alt'), btn('bakery:reset', '重新开店')),
      }
    if (op === 'reset' || op === 'act') {
      const next =
        op === 'reset' ? await setup() : { ...game, log: await advanceBakery(game, kind as Action) }
      this.current = (await record<Game>(key, (old) => {
        if (
          !old ||
          old.log.story.run !== game.log.story.run ||
          old.log.entries.length !== game.log.entries.length
        )
          throw new Error('另一窗口已更新面包铺，请从手记重新打开。')
        return next
      }))!
    }
    const log = this.current.log
    const a = op === 'check' ? await reconcile(log) : (await replay(log, !!log.checkpoint)).state
    return ledger(log, a, op === 'check')
  }
}
