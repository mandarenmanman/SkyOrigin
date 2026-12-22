import { button as btn, group, esc, item, hint, row } from '../ui'
import type { Harbor } from '../net/harbor'
import type { Pane } from '../panels'
import { head } from '../net/protocol'
import { readTurn } from '../net/turn'
import { networkPicker } from '../discovery/panes'
import { marker, markers, legend, findCopy, type Marker } from './chart'
import { wordList, type Level } from './content'
import { mailbox } from './mail'
import { prose } from './reading'
import type { Arrival } from './log'
import { nowSeconds } from '../relay/entry'

const timestamp = (n: number) =>
  new Date(n).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
const tag = (key: string) => esc(key.slice(0, 7) + '…' + key.slice(-4))
const source: Record<Arrival, string> = {
  charted: '旧航图',
  met: '当面相遇',
  card: '飞艇捎信',
  page: '书页出处',
  copy: '离岛代管',
  invite: '邀请航线',
  entry: '中继入口',
  registered: '本人核实凭证',
  commerce: '商业航线',
}
const heading = (s: string) => '<h3 class="subtitle">' + s + '</h3>'
const tab = (next: string, title: string, current: string) =>
  btn(next, title, next === current ? 'chosen' : '')
const cardRow = (m: Marker) =>
  row(
    'port:card:' + m.key,
    (m.pin?.unseen ? '新 · ' : '') + esc(m.name),
    legend(m) + ' · ' + tag(m.key),
    item('island'),
  )
const book = 'port:book'
const deck = 'port:deck'
function list(h: Harbor, screen: string): Pane {
  const log = h.logbook
  const [, op, filter] = screen.split(':')
  const all = markers(h).slice(1)
  const choice =
    filter === 'friends'
      ? all.filter((m) => m.friend)
      : filter === 'stars'
        ? all.filter((m) => m.pin?.favorite)
        : filter === 'new'
          ? all.filter((m) => m.pin?.unseen)
          : all
  const sorted = choice.sort(
    (a, b) =>
      Number(!!b.pin?.unseen) - Number(!!a.pin?.unseen) ||
      Number(!!b.pin?.favorite) - Number(!!a.pin?.favorite) ||
      b.slot - a.slot,
  )
  return {
    title: '岛屿名册',
    back: 'atlas:home',
    body:
      '<div class="road-options">' +
      tab(book, '全部 ' + all.length, screen) +
      tab(book + ':new', '未读 ' + log.unread, screen) +
      tab(book + ':friends', '好友', screen) +
      tab(book + ':stars', '收藏', screen) +
      '</div>' +
      row('port:references', '出处簿 · ' + log.references.length, '从书楼收下的原作线索', item('book')) +
      (log.unread ? btn('port:read', '全部标为已读', 'alt') : '') +
      (sorted.map(cardRow).join('') ||
        hint(
          op === 'book' && filter ? '这里还没有记录。' : '第一次远航可先找朋友，或从公开推荐中寻访原作者。',
        )) +
      row('find:home', '寻找朋友', '本机双开或公共中继', item('compass')),
  }
}
function references(h: Harbor): Pane {
  const rows = h.logbook.references.map((r) => {
    const target = marker(h, r.key)
    const match = target?.islandId === r.islandId
    const known = h.chart.members.get(r.islandId)?.key === r.key
    const view = known ? h.peers.get(r.islandId)?.edition : undefined
    const via = marker(h, r.via)
    const open = view?.books.some((b) => b[0] === r.article)
    return (
      '<article><b>' +
      (known ? esc(h.name(r.islandId)) : '待核对作者') +
      ' · ' +
      tag(r.key) +
      '</b>' +
      hint(timestamp(r.at) + ' · ' + (via ? esc(via.name) : tag(r.via)) + ' 推荐') +
      '<details><summary>核对出处</summary><code class="fingerprint">' +
      esc(r.key) +
      '</code><small>来源岛 ' +
      esc(r.islandId) +
      '　书页 ' +
      esc(r.article) +
      '</small></details>' +
      (open
        ? btn('net:article:' + r.islandId + ':' + r.article, '读原作')
        : view
          ? hint('此页已不在原作者的公开书架。')
          : match
            ? btn('atlas:locate:' + r.key, '在云海图核对')
            : hint('尚缺可核实的名片。可回推荐者的书楼寻访。')) +
      btn('port:unclip:' + r.ref, '移除此条', 'alt') +
      '</article>'
    )
  })
  return {
    title: '出处簿',
    back: book,
    body:
      hint('只存推荐人、原作者及书页编号。核实作者并获准拜访后，才可打开当前的公开原作。') +
      (rows.join('') || hint('在访客书架打开一条推荐，选择「夹入出处簿」。')),
  }
}
function deckPane(h: Harbor): Pane {
  const log = h.logbook
  const active = [...h.peers.values()].filter((p) => p.hosting || p.request || p.visiting !== 'none')
  const friends = markers(h).filter((m) => log.state(m.key) === 'incoming')
  return {
    title: '来访管理',
    back: 'dock',
    body:
      (h.introductions.invite
        ? row('port:intro', '核对牵线请求', '同意建立连接后仍需另行允许登岛。', item('mail'))
        : '') +
      (h.finder.incoming
        ? row('find:home', '查看连接申请', '核对对方的身份与连接方式。', item('compass'))
        : '') +
      (h.relay.contact.incoming ? row('relay:home', '查看社区联系', '核对本次申请。', item('compass')) : '') +
      heading('栈桥上 · ' + active.length) +
      (active
        .map((p) =>
          row(
            'net:peer:' + p.other.islandId,
            esc(h.name(p.other.islandId)),
            [
              p.request ? '有人申请登岛' : '',
              p.hosting ? '接待中' : '',
              p.visiting === 'granted' ? '已准许登岛' : p.visiting === 'waiting' ? '等待回应' : '',
            ]
              .filter(Boolean)
              .join(' · '),
            item('island'),
          ),
        )
        .join('') || hint('暂无拜访。岛主每次同意后，访客才能登岛。')) +
      (friends.length ? heading('待回友书') + friends.map(cardRow).join('') : '') +
      group(btn('port:book:friends', '我的好友'), btn('port:book:stars', '收藏', 'alt')) +
      row('net:settings', '接待方式', '公开、隐居或封闭', item('settings')) +
      row('port:safety', '内容防护', '查看屏蔽名单', item('scroll')) +
      heading('往来足迹 · ' + log.visits.length) +
      (log.visits
        .map((v) => {
          const m = marker(h, v.key)
          return m
            ? row(
                'port:card:' + v.key,
                esc(m.name),
                timestamp(v.at) + ' · ' + { guest: '获准拜访', host: '来我岛上', copy: '漫游副本' }[v.kind],
                item('compass'),
              )
            : ''
        })
        .join('') || hint('这里会记下最近 80 次往来，仅保存在本机。')) +
      (log.visits.length ? btn('port:forget', '清理足迹', 'alt') : ''),
  }
}
function profile(h: Harbor): Pane {
  const l = h.logbook
  return {
    title: '我的名片',
    back: 'dock',
    body:
      '<div class="island-calling">' +
      item('island') +
      '<div><strong>' +
      esc(h.name(h.me.islandId)) +
      '</strong><small>' +
      tag(h.me.key) +
      ' · ' +
      { quiet: '隐居', open: '公开', closed: '封闭' }[h.mode] +
      '</small></div></div>' +
      hint('公开广播只带岛名、岛屿编号、身份指纹、版本、功能和签名。隐居后已传出的名片可能继续流传。') +
      row('net:settings', '选择接待方式', '这里也可以控制公开看图权限。', item('settings')) +
      '<label class="field" for="nick">称呼 · 选填<input maxlength="16" id="nick" autocomplete="off" value="' +
      esc(l.nickname) +
      '"></label>' +
      '<label class="field" for="bio">岛屿简介 · 选填<textarea maxlength="80" id="bio">' +
      esc(l.bio) +
      '</textarea></label>' +
      hint('仅在连接后，公开岛主或双方好友才会应询分享称呼与简介。对方可在本机留存。请勿填写私人联系方式。') +
      btn('port:saveProfile', '保存名片'),
  }
}
function safety(h: Harbor): Pane {
  const l = h.logbook
  const receipt = { friends: '只收好友来信', known: '所有已核实岛主', off: '暂停收信' }
  const levels = {
    standard: '标准 · 非好友逐图审核',
    manual: '手动 · 所有人逐图审核',
    strict: '谨慎 · 敏感文字隐藏，照片仅单次查看',
  }
  return {
    title: '内容防护',
    back: 'dock',
    body:
      '<label class="field" for="guard">接收偏好<select id="guard">' +
      Object.entries(levels)
        .map(([k, v]) => `<option value="${k}" ${l.policy.level === k ? 'selected' : ''}>${v}</option>`)
        .join('') +
      '</select></label>' +
      hint(
        '含外链、异常字符或敏感词的内容会折叠显示。谨慎模式额外隐藏联系方式、暴力等提示词。文字仅以纯文本展示。',
      ) +
      '<label class="field" for="words">我的过滤词 · 每行一个<textarea id="words" maxlength="1024" placeholder="最多 40 个，每个不超过 24 字">' +
      esc(l.policy.words.join('\n')) +
      '</textarea></label>' +
      '<label class="field" for="post-policy">接收岛主留言<select id="post-policy">' +
      Object.entries(receipt)
        .map(([k, v]) => `<option value="${k}" ${l.post === k ? 'selected' : ''}>${v}</option>`)
        .join('') +
      '</select></label>' +
      '<label class="check"><input type="checkbox" id="allow-intro" ' +
      (l.introduced ? 'checked' : '') +
      '><span>允许为别人转交牵线消息，公开时也接收新请求</span></label>' +
      hint('介绍人能看到双方身份与联系时间。只转交配对消息，不能因此读取聊天或书页。') +
      btn('port:policy', '保存防护设置') +
      heading('本机审核') +
      hint(
        '图片会核对来源、文件指纹、尺寸和静态格式。画面内容由你判断，未审核的陌生图片不会自动下载。规则可能误判或漏判。',
      ) +
      hint(
        '已认可 ' +
          l.kept.size +
          ' 张 · 已隐藏 ' +
          l.hidden.size +
          ' 张 · 本次限流 ' +
          h.flood.dropped +
          ' 次',
      ) +
      (l.kept.size || l.hidden.size ? btn('port:resetImages', '重置图片审核记录', 'alt') : '') +
      heading('屏蔽名单 · ' + l.blocked.size) +
      ([...l.blocked]
        .map((key) => row('port:unblock:' + key, '解除屏蔽', tag(key), item('people')))
        .join('') || hint('从岛屿详情可按身份指纹屏蔽。屏蔽会一直保留，直到你在这里解除。')),
  }
}
function via(h: Harbor, m: Marker) {
  const pin = m.pin
  return [pin?.recent, pin?.via]
    .flatMap((k) => (k ? [h.byKey(k)] : []))
    .find((p) => p?.link.active && p.link.features.includes('passage/1'))
}
function relations(h: Harbor, m: Marker) {
  const key = m.key,
    state = h.logbook.state(key)
  if (state === 'incoming')
    return (
      '<div class="knock"><p>对方希望与你结为好友，成为好友后仍需单独同意拜访。</p>' +
      group(btn('port:no:' + key, '婉拒', 'alt'), btn('port:yes:' + key, '同意友书')) +
      '</div>'
    )
  if (state === 'friends' || state === 'waiting')
    return btn('port:no:' + key, state === 'friends' ? '解除好友关系' : '撤回友书', 'alt')
  return h.byKey(key)?.link.features.includes('friend/1') ? btn('port:yes:' + key, '送出友书', 'alt') : ''
}
function island(h: Harbor, m: Marker): Pane {
  const { key, islandId: id, pin } = m
  if (!pin) return profile(h)
  const l = h.logbook,
    p = h.byKey(key)
  const intro = pin.via ? marker(h, pin.via) : undefined
  const guest = via(h, m)
  const copy = findCopy(h, key)
  const keeper = copy ? h.byKey(copy.keeper) : undefined
  const routeName = guest ? esc(h.name(guest.other.islandId)) : ''
  const known = m.state !== 'unknown'
  const canReach = !p && guest && h.mode !== 'closed' && h.compatible(m) && !h.chart.conflicts.has(id)
  const registered = h.chart.members.get(id)?.key === key
  const pending = [...h.chart.pending.values()].find((c) => c.owner === key && c.islandId === id)
  const description = pin.nickname !== undefined || pin.bio !== undefined
  return {
    title: '岛屿详情',
    back: 'atlas:locate:' + key,
    body:
      '<div class="island-calling">' +
      item('island') +
      '<div><strong>' +
      esc(m.name) +
      '</strong><small>' +
      legend(m) +
      '</small></div></div>' +
      hint(
        timestamp(pin.first) +
          ' · ' +
          source[pin.source] +
          (intro ? ' · 来自 ' + esc(intro.name) : '') +
          (pin.visits ? ' · 往来 ' + pin.visits + ' 次' : ''),
      ) +
      (!known
        ? hint(
            pending
              ? '名片签名有效，归属待核对。核对前不显示岛名，也不转发。'
              : '这条出处还缺少可核对的名片。',
          )
        : '') +
      (description
        ? '<article><b>' +
          esc(pin.nickname ? l.name(pin.nickname) : '岛主') +
          '</b><div class="prose">' +
          prose(pin.bio || '暂未填写简介。', key) +
          '</div></article>'
        : '') +
      '<details class="copied"><summary>核对身份指纹 · ' +
      tag(key) +
      '</summary><code class="fingerprint">' +
      esc(key) +
      '</code><p>岛屿编号 ' +
      esc(id) +
      '</p></details>' +
      (p?.request ? row('net:peer:' + id, '有人申请登岛', '核对后处理', item('mail')) : '') +
      (p?.visiting === 'granted'
        ? group(btn('net:enter:' + id, '登岛散步'), btn('net:books:' + id, '读书', 'alt'))
        : p?.visiting === 'none' && p.link.features.includes('visit/1') && p.link.features.includes('library')
          ? btn('net:request:' + id, '申请登岛')
          : '') +
      (canReach
        ? row(
            'port:bridge:' + key,
            '请 ' + routeName + ' 牵线',
            '介绍人在线，目标岛仍需确认。',
            item('compass'),
          )
        : '') +
      (copy && keeper
        ? row(
            'net:' +
              (h.copies.reading.has(copy.signature) ? 'edition' : 'fetch') +
              ':' +
              keeper.other.islandId +
              ':' +
              copy.signature,
            copy.tourUntil ? '限时漫游副本' : '查看代管书架',
            '由 ' + esc(h.name(keeper.other.islandId)) + ' 接待',
            item('book'),
          )
        : '') +
      (p || (h.chart.cards.has(id) && known)
        ? row(
            'net:peer:' + id,
            p ? '联机与接待' : '查看联机入口',
            p ? '聊天、明信片、玉牌和代管' : '查看可用入口或本机缓存',
            item('island'),
          )
        : '') +
      (!p
        ? row(
            'find:home',
            '寻找岛主',
            h.certified && !registered ? '需先合并已见证的成员记录' : '可使用好友发现或交换文件',
            item('compass'),
          )
        : '') +
      (!p && !known
        ? row('net:members', '核实成员记录', '没有共同在线的介绍人时，可单独核对凭证。', item('scroll'))
        : '') +
      (known ? relations(h, m) : '') +
      group(
        btn('port:favorite:' + key, pin.favorite ? '取消收藏' : '收藏岛屿', 'alt'),
        btn('atlas:locate:' + key, '航图定位', 'alt'),
      ) +
      (p?.link.features.includes('friend/1')
        ? btn('port:about:' + key, description ? '刷新简介' : '询问岛主简介', 'alt')
        : '') +
      (registered ? row('port:write:' + key, '给岛主留言', '重连后由本机投递', item('mail')) : '') +
      (registered ? row('trade:new:' + id, '开辟商业航线', '商船往来不占邀请泊位。', item('bag')) : '') +
      btn('port:block:' + key, '屏蔽此身份', 'danger'),
  }
}
function bridge(h: Harbor, key?: string): Pane {
  const invitation = h.introductions.invite
  const pin = key && marker(h, key)
  const host = pin ? via(h, pin) : invitation?.via
  const remote = pin || invitation?.remote
  if (!host || !remote || !h.compatible(remote))
    return { title: '牵线联系', back: 'dock', body: hint('本次牵线已结束，或介绍人暂时不可达。') }
  return {
    title: pin ? '请朋友牵线' : '核对牵线请求',
    back: pin ? 'port:card:' + pin.key : 'dock',
    body:
      heading('介绍人 · ' + esc(h.name(host.other.islandId))) +
      hint('对方身份指纹，请先通过可信方式核对') +
      '<code class="fingerprint">' +
      esc(remote.key) +
      '</code>' +
      hint(
        '同意后仅与这个身份协商。介绍人能看到双方身份和联系时间。直连会交换候选网络地址。连上后仍需单独同意登岛。',
      ) +
      (h.finder.room && h.finder.canIntroduce
        ? hint('确认连接申请后停止当前寻找，保留已经连上的岛屿。')
        : h.finder.armed
          ? hint('确认连接申请后结束上一次自动重连授权，已连上的岛屿不受影响。')
          : '') +
      networkPicker +
      '<label class="check"><input id="pass-stun" type="checkbox"><span>尝试跨网直连，双方同意后用 Cloudflare STUN 探测公网地址，服务方可能看到 IP。</span></label></div>' +
      (pin
        ? btn('port:call:' + pin.key, '核对并申请连接')
        : group(
            btn('port:decline:' + invitation!.initial.pubkey, '婉拒并通知', 'alt'),
            btn('port:accept:' + invitation!.initial.pubkey, '同意并连接'),
          )) +
      hint('双方选择相同的传输方式。选择 TURN 时各自提供临时配置。'),
  }
}
export function portPage(h: Harbor, screen: string, sailing = false): Pane {
  const [, op, key] = screen.split(':')
  const m = marker(h, key)
  switch (op) {
    case 'mail':
    case 'write':
    case 'letter':
    case 'remove':
      return mailbox(h, screen, sailing)
    case 'references':
      return references(h)
    case 'deck':
      return deckPane(h)
    case 'safety':
      return safety(h)
    case 'profile':
      return profile(h)
    case 'card':
      if (m) return island(h, m)
      break
    case 'intro':
      return bridge(h)
    case 'bridge':
      if (m) return bridge(h, key)
      break
    case 'block':
      return {
        title: '屏蔽岛主',
        back: 'port:card:' + key,
        body:
          hint(
            '此身份将无法与你重连。屏蔽会清除本机的收藏标记、好友关系、来访足迹、双方留言、相关出处和图片缓存，停止本次寻找，撤销相关代管。离线方需重连才会收到撤销。',
          ) +
          hint('已发出的承诺和货单仍然有效，屏蔽期间无法直接结算。解除后需重新建立联系。') +
          '<code class="fingerprint">' +
          esc(key) +
          '</code>' +
          btn('port:stop:' + key, '确认屏蔽', 'danger'),
      }
    case 'unblock':
      return {
        title: '解除屏蔽',
        back: 'port:safety',
        body:
          '<code class="fingerprint">' +
          esc(key) +
          '</code>' +
          hint('解除后可以再次联系，不会自动添加好友或发起连接。') +
          btn('port:restore:' + key, '确认解除'),
      }
    case 'forget':
      return {
        title: '清理足迹',
        back: deck,
        body:
          hint('清除本机往来时间和次数，保留好友、收藏和账本。') + btn('port:erase', '确认清理', 'danger'),
      }
  }
  return list(h, screen)
}
export async function portAction(h: Harbor, screen: string) {
  const [, op, key] = screen.split(':')
  const l = h.logbook,
    m = marker(h, key),
    pin = m?.pin
  const val = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!.value.trim()
  const checked = (id: string) => document.querySelector<HTMLInputElement>('#' + id)!.checked
  const card = 'port:card:' + key
  switch (op) {
    case 'unclip':
      l.references = l.references.filter((r) => r.ref !== key)
      await l.persist()
      return 'port:references'
    case 'send':
      return 'port:letter:' + (await h.post.send(key, val('post-note')))
    case 'letter':
      await h.post.read(key)
      return screen
    case 'retry':
      h.post.retry(key)
      return 'port:letter:' + key
    case 'discard':
      await h.post.remove(key)
      return 'port:mail'
    case 'read':
      await l.mark()
      return book
    case 'card':
      if (pin?.unseen) await l.mark(key)
      return screen
    case 'star':
    case 'favorite':
      if (!pin) throw Error('尚未找到这座岛。')
      pin.favorite = !pin.favorite
      await l.mark(key)
      return op === 'star' ? 'atlas:locate:' + key : card
    case 'yes':
    case 'no':
      if (!pin) throw Error('未核实此身份。')
      await l.change(pin, op === 'yes', h.byKey(key))
      return card
    case 'stop':
      await h.block(key)
      return 'port:safety'
    case 'restore':
      if (l.blocked.has(key)) await l.block(key, false)
      return 'port:safety'
    case 'erase':
      for (const p of l.pins.values()) {
        delete p.visits
        delete p.last
      }
      l.visits = []
      await l.persist()
      return deck
    case 'saveProfile':
      await l.profile(val('nick'), val('bio'))
      return 'dock'
    case 'policy': {
      const level = val('guard') as Level
      if (!['standard', 'manual', 'strict'].includes(level)) throw Error('请选择接收偏好。')
      l.policy = { level, words: wordList(val('words')) }
      l.glance.clear()
      const receipt = val('post-policy')
      l.post = receipt === 'off' || receipt === 'known' ? receipt : 'friends'
      l.introduced = checked('allow-intro')
      if (!l.introduced) {
        h.introductions.clear()
        if (h.finder.room?.passage) h.finder.stop()
      }
      await l.persist()
      return 'dock'
    }
    case 'resetImages':
      l.kept.clear()
      l.hidden.clear()
      l.glance.clear()
      await l.persist()
      return 'port:safety'
    case 'about': {
      const p = h.byKey(key)
      if (p) {
        p.askedProfile = true
        p.link.send({ ...head('friend/1'), op: 'ask' })
      }
      return card
    }
    case 'decline':
      await h.introductions.decline(key)
      return 'dock'
    case 'call':
    case 'accept': {
      const invite = h.introductions.invite
      const guest = m && via(h, m)
      const path =
        op === 'call'
          ? guest && m
            ? { via: guest, remote: { key: m.key, islandId: m.islandId } }
            : undefined
          : invite && invite.initial.pubkey === key && invite.until > nowSeconds()
            ? invite
            : undefined
      if (!path) throw Error('这次牵线已过期。')
      const mode = val('find-turn-mode')
      const turn = mode === 'off' ? undefined : readTurn(val('find-turn-profile'), mode)
      await h.finder.through(path, !turn && checked('pass-stun'), turn)
      return 'find:home'
    }
  }
  return screen
}
