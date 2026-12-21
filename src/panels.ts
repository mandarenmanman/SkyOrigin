import { portrait, toggle, workSwitch, warehouse, workshop } from './workshop'
import { chip, row, button as btn, group, hint, esc, icon, item } from './ui'
import { type Island, type Role, kinds, people, roles, objective, pages, clock, room } from './state'
import { planning, treePane, canalPane } from './planning'
import { validPlan } from './routes'
import { activeWorld } from './world/registry'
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
const shelf = (view: string, loft = 'home') => (loft === 'home' ? view : view + ':' + loft)
const loftPicker = (s: Island, id: string, label: string, active: string, skip?: string) =>
  '<label class="field">' +
  label +
  '<select id="' +
  id +
  '">' +
  s.lofts
    .filter((l) => l.id !== skip)
    .map(
      (l) =>
        '<option value="' +
        l.id +
        '" ' +
        (l.id === active ? 'selected' : '') +
        '>' +
        esc(l.name) +
        '</option>',
    )
    .join('') +
  '</select></label>'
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
      letter +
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
      const full = !room(s)
      return {
        title: '营造',
        wide: true,
        body:
          hint('选择景物与位置。每座新阁楼都自带一座独立的藏书楼。') +
          '<div class="grid blueprints">' +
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
          row('tree', '世界树 · 开拓新地', '引水、运粮与扩张', item('island')) +
          row(
            'bag',
            '剩余木材 ' + stock.wood,
            full ? '空地已用完，收起一件后再试' : '每小时云港都会补给新木材。',
            item('wood'),
          ) +
          Object.entries(s.decor)
            .map(([i, k]) =>
              row(
                'decor:' + i,
                s.lofts.find((l) => l.slot === +i)?.name || kinds[k!].name,
                '地块 ' + (+i + 1) + ' · 管理或迁移',
              ),
            )
            .join(''),
      }
    }
    case 'decor': {
      const k = s.decor[Number(arg)]!
      const loft = s.lofts.find((l) => l.slot === +arg)
      return {
        title: loft ? esc(loft.name) : kinds[k].name,
        body:
          '<canvas width="280" height="220" data-art="' +
          k +
          '"></canvas>' +
          (loft
            ? row('library:' + loft.id, '进入藏书楼', '书目与公开设置会随阁楼一起迁移。', item('book'))
            : '') +
          (k === 'gallery'
            ? row('gallery', '走进画廊', '展示公开相册。收起画廊不会删除照片。', item('camera'))
            : '') +
          hint('收起后归还全部 ' + kinds[k].cost + ' 份木材。') +
          group(btn((loft ? 'relocate:' : 'remove:') + arg, '收起', 'alt'), btn('move:' + arg, '迁移位置')),
      }
    }
    case 'relocate': {
      const loft = s.lofts.find((l) => l.slot === +arg)!
      const books = pages(s, false, loft.id)
      return {
        title: '收起' + esc(loft.name),
        back: 'decor:' + arg,
        body:
          '<p>书目共 ' +
          books.length +
          ' 页，迁移后保留原有的公开设置。请选择接收书目的阁楼。</p>' +
          (books.length ? '<blockquote>' + books.map((p) => esc(p.title)).join('、') + '</blockquote>' : '') +
          loftPicker(s, 'destination', '迁入', 'home', loft.id) +
          btn('dismantle:' + arg, '确认迁移并收起', 'danger'),
      }
    }
    case 'tree':
      return treePane(s)
    case 'canal':
      return canalPane(s)
    case 'plan':
      return planning(s, validPlan(arg) ? arg : 'detour')
    case 'dock':
      return {
        title: '云港',
        body:
          row('find:home', '自动发现好友', '本机双开，或通过公共中继寻找朋友。', item('compass')) +
          row('net:chart', '航图 · 好友联机', '查看连接、交换文件或拜访好友。', item('island')) +
          row(
            'world:home',
            activeWorld() ? '本世界 · 六个泊位' : '受邀小世界',
            activeWorld() ? '查看邀请关系或返回练习岛。' : '一起创世、签署邀请、进入新世界。',
            item('island'),
          ) +
          row('jade:list', '我的玉牌', '签发、转赠、求助与签收。', item('jade')) +
          row('shop:home', '桂婶的面包铺', '店铺备货，出示或转赠麦穗印。', item('bread')) +
          lead(
            'wood',
            '送木船正在返航',
            '再过 ' +
              (60 - (Math.floor(s.seconds) % 60)) +
              ' 分钟，船上会送来 ' +
              (s.roots.includes('ridge') ? 4 : 3) +
              ' 份木材。',
          ) +
          row('plan:detour', '水域岛运粮图', '试走两条粮道，送小麦到磨坊。', item('wheat')) +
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
                s.work[r]
                  ? s.drySince !== null && r !== 'baker'
                    ? '缺水停工 · 正在拾柴'
                    : '正在照料' + sitesName(people[r].place)
                  : '休息中，暂停自主劳作',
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
          row('tree', '世界树', '开拓山脊与湖岸，试走两条粮道。', item('island')) +
          row('dock', '云港', '查看泊位和补给', item('compass')) +
          row('duty:home', '离岛安排', '托付一次值守，回岛核对管家来信。', item('mail')) +
          row('bakery:open', '面包师的八张信物', '离岛七小时 · 预演领取、失联和签收。', item('bread')) +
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
        loft = s.lofts.find((l) => l.id === arg)?.id ?? 'home',
        list = pages(s, guest, loft)
      return {
        title: s.name.length > 4 ? '藏书楼' : esc(s.name) + ' · 藏书楼',
        body:
          group(
            tab(shelf('library', loft), '我的书架', !guest),
            tab(shelf('guest', loft), '访客视角', guest),
          ) +
          (s.lofts.length > 1
            ? '<div class="road-options">' +
              s.lofts.map((l) => btn(shelf(key, l.id), esc(l.name), l.id === loft ? 'chosen' : '')).join('') +
              '</div>'
            : '') +
          '<div class="books">' +
          (guest
            ? hint('本地预览 · 来访的人只能看到以下公开书页。')
            : loft === 'home'
              ? row('recipe', '葱油面', '听雨岛 · 林晚舟　仅自己可见', item('book'))
              : '') +
          list
            .map((p) =>
              row(
                (guest ? 'read:' : 'note:') + p.id,
                guest && p.source ? '岛主推荐' : esc(p.source?.withdrawn ? '原作者已撤回' : p.title),
                guest
                  ? p.source
                    ? esc(p.source.blurb || '查看出处')
                    : '岛主手记'
                  : (p.source ? '收藏 · ' : '') +
                      (p.published ? icon('eye') + ' 公开' : icon('lock') + ' 仅自己可见'),
                item('scroll'),
              ),
            )
            .join('') +
          '</div>' +
          (guest
            ? list.length
              ? ''
              : hint('这里还没有公开的书页。')
            : btn(shelf('write', loft), icon('pen') + '写一页')),
      }
    }
    case 'recipe':
      return {
        title: '我的收藏',
        body: recipe + group(btn('story', '重温往事', 'alt'), btn('reflect:recipe', '写下感悟')),
        back: 'library',
      }
    case 'reflect':
    case 'write':
    case 'note':
    case 'read': {
      const p = key === 'note' || key === 'read' ? s.notes.find((n) => n.id === arg) : undefined
      const loft = p?.loft ?? (key === 'write' && arg ? arg : 'home')
      const inspired = key === 'reflect' ? arg : p?.inspiration
      if (key === 'read' && !p?.published) return panel('guest', s)
      if (p?.source) {
        const src = p.source
        if (key === 'read')
          return {
            title: '书楼推荐',
            back: shelf('guest', loft),
            body:
              '<p class="prose">' +
              esc(src.blurb || '岛主推荐你读一读这页书。') +
              '</p>' +
              hint('推荐者 · ' + esc(s.name) + ' 岛主<br>原作者公钥 · ' + esc(src.owner.slice(0, 8)) + '…') +
              hint('原文由作者提供，来访者需另行申请访问。'),
          }
        return {
          title: '我的收藏',
          back: shelf('library', loft),
          body:
            '<h3 class="page-title">' +
            esc(src.withdrawn ? '原作者已撤回' : p.title) +
            '</h3>' +
            hint('原作 · ' + esc(src.name) + ' 岛主　' + new Date(src.at).toLocaleString('zh-CN') + ' 同步') +
            (src.withdrawn
              ? ''
              : '<p class="prose">' + esc(p.text) + '</p>' + btn('reflect:' + p.id, '写下感悟', 'alt')) +
            (s.lofts.length > 1 ? loftPicker(s, 'loft', '放入阁楼', loft) : '') +
            field('我的推荐语', 'blurb', src.blurb, 160, '例如，照着做过，值得一试。', true) +
            (src.withdrawn ? '' : check('public', '公开推荐语与出处', p.published)) +
            hint('公开推荐时不复制原文。感悟独立保存。') +
            group(btn('deleteNote:' + p.id, '删除', 'danger'), btn('saveCollection:' + p.id, '保存收藏')),
        }
      }
      if (key === 'read' && p)
        return {
          title: '公开书页',
          body: '<h3 class="page-title">' + esc(p.title) + '</h3><p class="prose">' + esc(p.text) + '</p>',
          back: shelf('guest', loft),
        }
      return {
        title: p ? '整理书页' : inspired ? '写下感悟' : '写一页',
        back: shelf('library', loft),
        body:
          (inspired
            ? hint(
                '读《' +
                  esc(
                    inspired === 'recipe'
                      ? '葱油面'
                      : s.notes.find((n) => n.id === inspired)?.title || '旧藏',
                  ) +
                  '》有感 · 关联仅自己可见',
              )
            : '') +
          (s.lofts.length > 1 ? loftPicker(s, 'loft', '放入阁楼', loft) : '') +
          field('标题', 'title', p?.title || '', 28, '例如，桥头的第一朵桃花') +
          field('正文', 'body', p?.text || '', 4000, '今天在岛上发生了什么？', true) +
          check('public', '放到公开书架', !!p?.published) +
          hint('公开后，获准登岛的访客可以阅读和收藏。') +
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
          row('preview:tour', '以访客身份逛岛', '查看公开布局、书架和画廊，预览期间本岛暂停。', icon('eye')) +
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
          row('help', '操作说明', '单岛生活与好友联机', icon('help')) +
          hint('天空之城 · SkyOrigin　v0.5.2　存档保存在当前浏览器。'),
      }
    case 'help':
      return {
        title: '操作说明',
        back: 'settings',
        body: '<article><p>轻点建筑、麦田或居民。用鼠标拖动画面，滚轮缩放。触摸屏支持双指缩放。</p><p>从岛名下的红旗开始。点击岛名可更名。手记里有「两只碗」、世界树、离岛安排和云港。</p><p>看面板、切到后台或离岛时，日常生产暂停。提前托付值守，回岛可核对一次收支。自动劳作会在亲手完成第一轮工序后启用。</p><p>在「云港」自动发现好友，或与可信好友交换文件。跨网直连受阻时，双方可选用 TURN 中转。连接后可申请登岛，找桂婶领取面包。只分享公开书页，照片另行授权。回到本岛时结束拜访。</p><p>空格暂停，＋ / － 缩放，数字 0 归位，Esc 返回。</p></article>',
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
  const published = photos.filter((p) => p.published).length
  return {
    title: '岛屿明信片',
    body:
      group(tab('album', '本地相册', !guest), tab('gallery', '访客视角', guest)) +
      (guest
        ? hint('本地预览 · 只展示公开照片。')
        : group(btn('camera', icon('camera') + '取景拍照'), btn('order', '画廊调序', 'alt', published > 1)) +
          hint('公开展示 ' + published + ' / 64 张 · 需在云港另行开启看图权限。')) +
      (list.length
        ? '<div class="grid prints">' +
          list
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
export function orderPane(photos: Photo[]): Pane {
  const publicPhotos = photos.filter((p) => p.published)
  return {
    title: '画廊调序',
    back: 'album',
    body:
      hint('来访者先看到封面，之后按这里的顺序翻阅。') +
      publicPhotos
        .map(
          (p, i) =>
            '<div class="print-order"><img alt="" src="' +
            esc(p.url) +
            '"><b>' +
            esc(p.title || '未题名') +
            '</b>' +
            btn('earlier:' + p.id, '前移', 'tab', i > 0) +
            btn('later:' + p.id, '后移', 'tab', i < publicPhotos.length - 1) +
            '</div>',
        )
        .join(''),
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
      hint('封面会一并公开。打开云港的看图权限后，已连接的好友可查看公开照片。') +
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
