import { portrait, toggle, workSwitch, warehouse, workshop } from './workshop'
import { chip, row, button as btn, group, hint, esc, icon, item } from './ui'
import { type Island, type Role, kinds, people, roles, objective, pages, clock } from './state'
import { type Decor } from './decor'
import type { Photo } from './photos'
export type Pane = { title: string; body: string; back?: string; wide?: boolean }
const lead = (name: string, title: string, description: string) =>
  '<div class="lead">' + item(name) + '<div><h3>' + title + '</h3><p>' + description + '</p></div></div>'
const field = (label: string, id: string, v: string, limit: number, holder = '', multi = false) =>
  '<label class="field">' +
  label +
  (multi
    ? '<textarea maxlength="' +
      limit +
      '" id="' +
      id +
      '" placeholder="' +
      holder +
      '">' +
      esc(v) +
      '</textarea>'
    : '<input maxlength="' +
      limit +
      '" id="' +
      id +
      '" autocomplete="off" value="' +
      esc(v) +
      '" placeholder="' +
      holder +
      '">') +
  '</label>'
const tag = (s: string) => '<span class="tag">' + s + '</span>'
const tab = (id: string, name: string, current: boolean) => btn(id, name, current ? 'tab selected' : 'tab')
const recipe =
  '<article><h3>葱油面</h3><small>听雨岛 · 林晚舟</small><p>小葱切段，用小火慢慢煨。等到葱白转成浅褐色，沿锅边淋一圈酱油。</p><p>细面另煮。捞面之前，先舀一勺面汤烫碗。把水倒掉，拌上葱油，再铺两段酥葱。</p><blockquote>若有人晚归，先留半碗葱油。听到脚步声，再下第二把面。</blockquote></article>'
const storyTitles = ['一碗热面', '小灶的火', '临别赠玉', '多年以后', '一纸回信', '两只碗']
function story(s: Island): Pane {
  const id = s.prologue
  const letter =
    lead('mail', '春日喜帖', '听雨岛 · 林晚舟 亲笔') +
    '<article><p>那年你在我家借宿，走时留下了一块玉牌。如今桃花又开了，我就要成亲啦。</p><p>我们什么都不缺。若这块玉牌还作数，愿不愿意送我们一句祝福？</p></article>'
  const content = [
    '<p>那年，一场雨把你困在了陌生的听雨岛。阁楼留着灯，藏书楼里有一页摊开的菜谱。</p>' +
      recipe +
      btn('next:0', '收藏菜谱，去灶边'),
    lead('book', '灶台上只放着一只碗', '雨还在下，灶膛里的柴火噼啪作响。') +
      '<p>照着旁注，先舀一勺滚热的面汤。烫过的碗捧在手里，指尖也慢慢暖和起来。</p>' +
      btn('next:1', '烫碗，捞面，拌上葱油'),
    lead('jade', '给林晚舟留一块玉牌', '那顿饭替你驱散了整夜的寒气。') +
      '<blockquote>往后有需要时，凭这块玉牌来找我。我愿为你做一件力所能及的事。</blockquote>' +
      field('落款', 'signature', s.signature || '云游客', 12) +
      btn('next:2', '署名留牌'),
    letter + btn('next:3', '铺纸写下祝福'),
    field('给林晚舟与爱人', 'blessing', s.draft, 160, '愿往后每一顿热饭，都有人一起吃。', true) +
      group(btn('example', '用示例', 'alt'), btn('next:4', '寄出祝福')),
    lead('jade', '已兑现 · 林晚舟已签收', '这块玉牌现已作废。') +
      '<article><p>“' +
      esc(s.blessing) +
      '”</p><p class="by">—— ' +
      esc(s.signature) +
      '</p><blockquote>随回信寄来的画上，还是那口小灶。只不过这一次，灶台上并排放着两只碗。</blockquote></article>' +
      group(btn('recipe', '重读菜谱', 'alt'), btn('library', '回到藏书楼')),
  ]
  return {
    title: '两只碗 · ' + storyTitles[id],
    back: 'journal',
    body:
      `<div class="chapter" aria-label="序章 第 ${id + 1} 节">序章 ${storyTitles.map((t, i) => '<i class="' + (i <= id ? 'filled' : '') + '" title="' + t + '"></i>').join('')} ${id + 1} / 6</div>` +
      content[id] +
      hint('本地故事 · 剧情玉牌仅在这段往事中有效'),
  }
}
export function panel(view: string, s: Island): Pane {
  const [key, arg] = view.split(':')
  const stock = s.stock
  const cost = (wood: number) => chip('wood', wood)
  const { day, time } = clock(s)
  switch (key) {
    case 'field':
    case 'mill':
    case 'oven':
      return workshop(key, s)
    case 'bag':
      return warehouse(s)
    case 'build': {
      const full = Object.keys(s.decor).length >= 6
      return {
        title: '营造',
        wide: true,
        body:
          hint('选择景物，再在岛上挑个位置。点已放置的景物可以迁移或收起。') +
          '<div class="grid">' +
          Object.entries(kinds)
            .map(([k, d]) =>
              btn(
                'place:' + k,
                '<canvas width="280" height="220" data-art="' +
                  k +
                  '"></canvas><b>' +
                  d.name +
                  '</b>' +
                  cost(d.cost),
                'project',
                !full && stock.wood >= d.cost,
              ),
            )
            .join('') +
          '</div>' +
          row(
            'bag',
            '剩余木材 ' + stock.wood,
            full ? '空地已用完，收起一件后再试' : '每小时云港都会补给新木材。',
            item('wood'),
          ),
      }
    }
    case 'decor': {
      const k = s.decor[Number(arg)]!
      return {
        title: kinds[k].name,
        body:
          '<canvas width="280" height="220" data-art="' +
          k +
          '"></canvas>' +
          hint('收起后归还全部 ' + kinds[k].cost + ' 份木材。') +
          group(btn('remove:' + arg, '收起', 'alt'), btn('move:' + arg, '迁移位置')),
      }
    }
    case 'tree':
      return {
        title: '崖上的古树',
        body:
          lead('island', '风从云海那头来', '树下有人系了一条红绸，写着「岁岁平安」。') +
          btn('write', '把这一刻写下来'),
      }
    case 'dock':
      return {
        title: '云港',
        body:
          lead(
            'wood',
            '送木船正在返航',
            '再过 ' + (60 - (Math.floor(s.seconds) % 60)) + ' 分钟，船上会送来 3 份木材。',
          ) +
          row('story', '两只碗', '重温在听雨岛借宿的那一夜。', item('jade')) +
          row('album', '岛屿明信片', '收好沿途风景。', item('island')),
      }
    case 'people':
      return {
        title: '岛上居民',
        body:
          roles
            .map((r) =>
              row(
                'resident:' + r,
                people[r].name + ' · ' + people[r].job,
                s.work[r] ? '正在照料' + sitesName(people[r].place) : '休息中，暂停自主劳作',
                portrait(r),
              ),
            )
            .join('') + hint('在岛上直接点居民，也可以和他们说话。'),
      }
    case 'resident': {
      const r = arg as Role,
        p = people[r]
      return {
        title: p.name + ' · ' + p.job,
        back: 'people',
        body:
          `<div class="speech">${portrait(r)}<p>「${p.line}」</p></div>` +
          workSwitch(s, r, true) +
          group(btn('locate:' + r, '找到我', 'alt'), btn(p.place, '去' + sitesName(p.place))),
      }
    }
    case 'journal':
      return {
        title: '岛主手记',
        body:
          row(
            'story',
            '两只碗',
            s.prologue === 5 ? '玉牌已兑现，重读那封回信。' : '序章 · ' + storyTitles[s.prologue],
            item('jade'),
          ) +
          row('album', '岛屿明信片', '查看相册和封面', item('camera')) +
          row('objectives', '岛上小事', '查看下一件可以做的事', item('scroll')) +
          '<h3 class="subtitle">最近的岛务</h3><div class="logs">' +
          (s.log.length
            ? s.log
                .map((v) => {
                  const [time, ...text] = v.split('　')
                  return '<p><time>' + esc(time) + '</time>' + esc(text.join('　')) + '</p>'
                })
                .join('')
            : '<p><time>第 1 日  08:00</time>飞艇在清晨靠岸。</p>') +
          '</div>',
      }
    case 'objectives':
      return {
        title: '岛上小事',
        back: 'journal',
        body:
          '<div class="steps">' +
          objective(s)
            .map((o) =>
              row(
                o.target,
                o.text,
                '',
                o.done ? icon('check') : icon('pin'),
                o.done ? tag('完成') : icon('arrow'),
              ),
            )
            .join('') +
          '</div>',
      }
    case 'story':
      return story(s)
    case 'library':
    case 'guest': {
      const guest = key === 'guest',
        list = pages(s, guest)
      return {
        title: s.name.length > 4 ? '藏书楼' : esc(s.name) + ' · 藏书楼',
        body:
          group(tab('library', '我的书架', !guest), tab('guest', '访客视角', guest)) +
          '<div class="books">' +
          (guest
            ? hint('本地预览 · 来访的人只能看到以下公开书页。')
            : row('recipe', '葱油面', '听雨岛 · 林晚舟　仅自己可见', item('book'))) +
          list
            .map((p) =>
              row(
                (guest ? 'read:' : 'note:') + p.id,
                esc(p.title),
                guest ? '岛主手记' : p.published ? icon('eye') + ' 公开' : icon('lock') + ' 仅自己可见',
                item('scroll'),
              ),
            )
            .join('') +
          '</div>' +
          (guest
            ? list.length
              ? ''
              : hint('这里还没有公开的书页。')
            : btn('write', icon('pen') + '写一页')),
      }
    }
    case 'recipe':
      return { title: '我的收藏', body: recipe + btn('story', '翻开这碗面的往事'), back: 'library' }
    case 'write':
    case 'note':
    case 'read': {
      const p = s.notes.find((n) => n.id === arg)
      if (key === 'read' && p?.published)
        return {
          title: '公开书页',
          body: '<h3 class="page-title">' + esc(p.title) + '</h3><p class="prose">' + esc(p.text) + '</p>',
          back: 'guest',
        }
      return {
        title: p ? '整理书页' : '写一页',
        back: 'library',
        body:
          field('标题', 'title', p?.title || '', 28, '例如，桥头的第一朵桃花') +
          field('正文', 'body', p?.text || '', 4000, '今天在岛上发生了什么？', true) +
          check('public', '放到公开书架', !!p?.published) +
          hint('当前仅保存在本机，可通过访客视角检查公开内容。') +
          group(
            p ? btn('deleteNote:' + p.id, '删除', 'danger') : '',
            btn('saveNote:' + (p?.id || ''), '保存书页'),
          ),
      }
    }
    case 'profile':
      return {
        title: '我的天空之城',
        body:
          lead('island', esc(s.name), '春 · 第 ' + day + ' 日　' + time + '　岛民 3 人') +
          field('岛名', 'islandName', s.name, 8) +
          btn('rename', '保存岛名') +
          row('album', '风景明信片', '查看相册或选一张封面', item('camera')) +
          hint('本地岛屿编号　' + esc(s.id.slice(0, 8).toUpperCase())),
      }
    case 'settings':
      return {
        title: '设置',
        body:
          toggle('sound', '音乐与环境音', '琴声、山风与溪水', icon('music'), s.music) +
          toggle('labels', '地名标记', '隐藏后仍可点击建筑', icon('pin'), s.labels) +
          toggle('motion', '自然动效', '落花、飞鸟与流水', icon('sun'), s.motion) +
          row('fullscreen', '切换全屏', '', icon('fit')) +
          row('help', '操作说明', '本地单岛试玩版', icon('help')) +
          hint('天空之城 · SkyOrigin　v0.1　存档保存在当前浏览器。'),
      }
    case 'help':
      return {
        title: '操作说明',
        back: 'settings',
        body: '<article><p>轻点建筑、麦田或居民。用鼠标拖动画面，滚轮缩放。触摸屏支持双指缩放。</p><p>从岛名下的红旗开始。点击岛名可更名，手记里有「两只碗」与明信片。时间旁的按钮可以暂停或加速。</p><p>每秒过一分钟。查看面板、切换到后台或离岛时，生产暂停。自动劳作会在亲手完成第一轮工序后启用。</p><p>空格暂停，＋ / － 缩放，数字 0 归位，Esc 返回。此版本仅在本机保存数据，尚未连接其他玩家。</p></article>',
      }
    default:
      return { title: '栖云岛', body: btn('close', '回到岛上') }
  }
}
function sitesName(site: string) {
  return site === 'field' ? '麦田' : site === 'mill' ? '水磨坊' : '烘焙坊'
}
const check = (id: string, name: string, on: boolean) =>
  '<label class="check"><input id="' +
  id +
  '" type="checkbox" ' +
  (on ? 'checked' : '') +
  '>' +
  name +
  '</label>'
export function albumPane(photos: Photo[], guest: boolean): Pane {
  const list = photos.filter((p) => !guest || p.published)
  const cover = list.find((p) => p.cover)
  return {
    title: '岛屿明信片',
    body:
      group(tab('album', '本地相册', !guest), tab('gallery', '访客视角', guest)) +
      (guest ? hint('本地预览 · 只展示公开照片。') : btn('camera', icon('camera') + '取景拍照')) +
      (list.length
        ? '<div class="grid prints">' +
          list
            .sort((a, b) => Number(b === cover) - Number(a === cover))
            .map((p) =>
              btn(
                (guest ? 'look:' : 'photo:') + p.id,
                '<img alt="" src="' +
                  p.url +
                  '"><b>' +
                  esc(p.title || '未题名') +
                  '</b><small>' +
                  (p.cover ? '岛屿封面' : p.published ? '公开' : '仅自己可见') +
                  '</small>',
                'project',
              ),
            )
            .join('') +
          '</div>'
        : hint(guest ? '这里还没有公开的风景。' : '趁着天光正好，拍下第一张明信片吧。')),
  }
}
export function photoPane(p: Photo, guest: boolean): Pane {
  const image = '<img class="fullphoto" src="' + p.url + '" alt="岛屿风景">'
  if (guest)
    return {
      title: '岛屿明信片',
      back: 'gallery',
      body:
        '<h3 class="page-title">' +
        esc(p.title || '未题名') +
        '</h3>' +
        image +
        '<p class="prose">' +
        esc(p.note) +
        '</p>',
      wide: true,
    }
  return {
    title: '我的明信片',
    back: 'album',
    wide: true,
    body:
      '<div class="postcard">' +
      image +
      '<div>' +
      field('标题', 'title', p.title, 30) +
      field('配文', 'body', p.note, 160, '记下这一刻的心情') +
      group(check('public', '公开展示', p.published), check('cover', '设为封面', p.cover)) +
      hint('仅在本机预览。设为封面时这张照片会一并设为公开。') +
      '</div></div>' +
      group(
        '<a class="alt" href="' +
          p.url +
          '" download="SkyOrigin-' +
          p.at +
          '.webp">' +
          icon('down') +
          '导出</a>',
        btn('deletePhoto:' + p.id, '删除', 'danger'),
        btn('savePhoto:' + p.id, '保存'),
      ),
  }
}
