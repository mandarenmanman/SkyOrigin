import './style.css'
import './panels.css'
import { IslandAudio } from './audio'
import { renderWindow } from './windows'
import { drawDecor, type Decor } from './decor'
import { Scene, slots, sites } from './scene'
import {
  people,
  kinds,
  advance,
  clock,
  fresh,
  log,
  objective,
  perform,
  place,
  remove,
  restore,
  storageKey,
  storyStep,
  type Island,
  type Job,
  type Role,
} from './state'
import { hud, icon, item, key, button, group } from './ui'
import { albumPane, panel, photoPane, type Pane } from './panels'
import { loadPhotos, savePhoto, deletePhoto, snapshot, type Photo } from './photos'

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!
const canvas = $<HTMLCanvasElement>('#world'),
  pins = $('#pins'),
  bar = $('#hud'),
  temp = $('#temp'),
  modal = $<HTMLDialogElement>('#dialog')
const audio = new IslandAudio()
let s: Island,
  storageOK = true
try {
  s = restore(localStorage.getItem(storageKey))
} catch {
  s = fresh()
  storageOK = false
}
const scene = new Scene(canvas, pins, s)
let paused = false,
  camera = false,
  screen = '',
  photos: Photo[] = []
let toastTimer = 0,
  pinGoal = '',
  lastMinute = -1,
  lastSaved = 0,
  ready = false
function toast(t: string) {
  const el = $('#toast')
  el.innerHTML = icon('leaf') + '<span></span>'
  el.querySelector('span')!.textContent = t
  el.classList.add('show')
  clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2400)
}
function save() {
  try {
    if (storageOK) localStorage.setItem(storageKey, JSON.stringify(s))
  } catch {
    storageOK = false
    toast('无法写入本地存档，请检查浏览器存储空间。')
  }
}
function changed() {
  save()
  sync(true)
  scene.dirty = true
}
function sync(force = false) {
  const goal = objective(s).find((o) => !o.done)
  $('#name').textContent = s.name
  $('#name').style.fontSize = Math.min(1.8, 8.3 / Math.max(1, s.name.length)) + 'em'
  document.body.classList.toggle('still', !s.motion)
  const { time, hour, day } = clock(s)
  $('#date').innerHTML = icon(hour >= 6 && hour < 18 ? 'sun' : 'moon') + '春 · 第 ' + day + ' 日'
  for (const [k, n] of Object.entries(s.stock)) {
    const count = $('#n-' + k)
    count.textContent = n >= 10000 ? (n / 10000).toFixed(1) + '万' : String(n)
    count.classList.toggle('large', n >= 1000)
    const tile = count.closest('button')!
    tile.setAttribute('aria-label', tile.dataset.resource + ' ' + n)
  }
  $('#clock').textContent = time
  $('#task').textContent = goal?.text || '今日岛务已毕'
  $('[data-do="speed"]').textContent = s.speed + '×'
  const pause = $('[data-do="pause"]')
  pause.innerHTML = icon(paused ? 'play' : 'pause')
  pause.setAttribute('aria-label', paused ? '继续' : '暂停')
  const music = $('[data-do="music"]')
  music.classList.toggle('muted', !s.music)
  music.setAttribute('aria-pressed', String(s.music))
  music.setAttribute('aria-label', s.music ? '关闭声音' : '开启声音')
  if (force || pinGoal !== (goal?.target || '')) {
    pinGoal = goal?.target || ''
    updatePins()
  }
}
function pin(action: string, x: number, y: number, content: string, cl: string, name: string) {
  return (
    '<button class="' +
    cl +
    '" aria-label="' +
    name +
    '" title="' +
    name +
    '" data-do="' +
    action +
    '" data-x="' +
    x +
    '" data-y="' +
    y +
    '">' +
    content +
    '</button>'
  )
}
function updatePins() {
  if (camera) {
    pins.innerHTML = ''
    return
  }
  if (scene.placing) {
    pins.innerHTML = slots
      .map(([x, y], i) => (s.decor[i] ? '' : pin('at:' + i, x, y, icon('plus'), 'spot', '放在这里')))
      .join('')
  } else {
    pins.innerHTML = ['library', 'mill', 'oven', 'field', 'dock']
      .map((id) => {
        const {
          point: [x, y],
          name,
        } = sites[id]
        if (id === pinGoal)
          return pin(
            id,
            x,
            y + 16,
            '<span class="objective">' +
              item(id === 'field' ? 'wheat' : id === 'oven' ? 'bread' : !s.repaired ? 'build' : 'flour') +
              '<i>!</i></span>',
            'target',
            name,
          )
        if (!s.labels || id === 'field') return ''
        return pin(id, x, y - 10, name, 'pin', name)
      })
      .join('')
  }
  scene.camera()
}
function present(p: Pane, view = screen) {
  renderWindow(modal, p, view)
  modal.querySelectorAll<HTMLCanvasElement>('canvas[data-art]').forEach((el) => {
    drawDecor(el.getContext('2d')!, el.dataset.art as Decor, 140, 207, 1.7, 0)
  })
  modal
    .querySelectorAll('input,textarea')
    .forEach((e) => e.addEventListener('input', () => modal.querySelector('.error')?.remove()))
}
function open(id: string) {
  const active = modal.querySelector<HTMLButtonElement>('button:focus')
  const sameView = screen === id
  screen = id
  present(panel(id, s))
  if (sameView && active?.getAttribute('role') === 'switch') {
    const next = Array.from(modal.querySelectorAll<HTMLButtonElement>('[role=switch]')).find(
      (el) => el.dataset.do === active.dataset.do,
    )
    next?.focus()
  }
}
let cancelDeletion: (() => void) | undefined
function close() {
  if (cancelDeletion) {
    cancelDeletion()
    cancelDeletion = undefined
    return
  }
  screen = ''
  modal.close()
}
modal.addEventListener('cancel', (e) => {
  e.preventDefault()
  close()
})
modal.addEventListener('click', (e) => {
  const b = modal.getBoundingClientRect()
  if (
    e.target === modal &&
    (e.clientX < b.x || e.clientX > b.right || e.clientY < b.y || e.clientY > b.bottom)
  )
    close()
})
function warn(t: string) {
  if (!modal.open) {
    toast(t)
    return
  }
  modal.querySelector('.error')?.remove()
  const error = document.createElement('div')
  error.className = 'error'
  error.textContent = t
  $('.pane').append(error)
  error.scrollIntoView({ block: 'nearest' })
}
const value = (id: string) => $<HTMLInputElement>('#' + id).value.trim()
const checked = (id: string) => $<HTMLInputElement>('#' + id).checked
function mode(kind: 'game' | 'placement' | 'camera') {
  close()
  camera = kind === 'camera'
  bar.hidden = kind !== 'game'
  temp.className = camera ? 'viewfinder' : ''
  if (kind !== 'placement') scene.placing = undefined
  if (kind === 'camera') {
    temp.innerHTML =
      '<div class="cameraBar">' +
      key('cancel', '取消取景', 'close') +
      key('minus', '缩小') +
      key('shoot', '拍下照片', 'camera', 'shutter') +
      key('plus', '放大') +
      key('album', '我的相册', 'album', 'album-key') +
      '</div>'
  } else if (scene.placing) {
    temp.innerHTML =
      '<div class="placement">' +
      item('build') +
      '选择' +
      kinds[scene.placing.kind].name +
      '的位置 ' +
      key('cancel', '取消', 'close', 'stud exit') +
      '</div>'
  } else temp.innerHTML = ''
  updatePins()
}
function finish(t: string, cue: 'harvest' | 'build' | 'book' | 'jade' | 'tap' = 'tap') {
  mode('game')
  changed()
  audio.cue(cue)
  toast(t)
}
async function album(guest = false) {
  mode('game')
  photos = await loadPhotos()
  screen = guest ? 'gallery' : 'album'
  present(albumPane(photos, guest))
}
function photo(p: Photo, guest = false) {
  screen = guest ? 'look' : 'photo'
  present(photoPane(p, guest))
}
function ask(id: string, t: string) {
  // Preserve even unsaved edits when closing the confirmation or pressing Esc.
  const nodes = Array.from(modal.childNodes)
  const view = modal.dataset.view!
  const style = modal.className
  const scroll = $('.pane').scrollTop
  const focused = modal.querySelector<HTMLButtonElement>('button:focus')
  cancelDeletion = () => {
    modal.replaceChildren(...nodes)
    modal.className = style
    modal.dataset.view = view
    $('.pane').scrollTop = scroll
    focused?.focus({ preventScroll: true })
  }
  present(
    {
      title: '确认删除',
      body:
        '<p>' +
        t +
        '删除后无法恢复。</p>' +
        group(button('cancelDelete', '取消', 'alt'), button(id, icon('trash') + '确认删除', 'danger')),
    },
    'confirm',
  )
  $<HTMLButtonElement>('[data-do="cancelDelete"]').focus()
}
const seen = new Set<string>()
async function act(id: string) {
  const [keyId, arg] = id.split(':')
  if (keyId !== 'sound' && keyId !== 'music')
    audio.cue(keyId === 'library' || keyId === 'story' ? 'book' : 'tap')
  switch (keyId) {
    case 'close':
    case 'cancelDelete':
      close()
      return
    case 'cancel':
      mode('game')
      return
    case 'goal':
      return act(objective(s).find((o) => !o.done)?.target || 'objectives')
    case 'plus':
      scene.zoom(1.2)
      return
    case 'minus':
      scene.zoom(1 / 1.2)
      return
    case 'home':
      scene.reset()
      return
    case 'pause':
      paused = !paused
      sync()
      toast(paused ? '岛上时光已暂停' : '岛上时光继续流动')
      return
    case 'speed':
      s.speed = s.speed === 4 ? 1 : s.speed === 2 ? 4 : 2
      paused = false
      changed()
      return
    case 'music':
    case 'sound':
      s.music = await audio.setEnabled(!s.music)
      changed()
      if (keyId === 'sound') open('settings')
      else toast(s.music ? '琴声与溪水 · 已开启' : '声音已关闭')
      return
    case 'fullscreen':
      if (document.fullscreenElement) await document.exitFullscreen()
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen()
      else warn('当前浏览器不支持全屏。')
      return
    case 'motion':
    case 'labels':
      s[keyId] = !s[keyId]
      changed()
      open('settings')
      return
    case 'toggle': {
      const r = arg as Role
      s.work[r] = !s.work[r]
      changed()
      open(screen)
      return
    }
    case 'locate': {
      const h = scene.hits.find((r) => r.id === 'resident:' + arg)
      close()
      if (h) scene.focus(h.x, h.y, 1.65)
      toast(people[arg as Role].name + ' 在这里')
      return
    }
    case 'job': {
      if (!perform(s, arg as Job)) {
        warn('现在还不能完成这项工作。')
        return
      }
      finish(s.log[0].split('　')[1], arg === 'repair' ? 'build' : 'harvest')
      return
    }
    case 'place':
    case 'move': {
      if (Object.keys(s.decor).length >= slots.length) {
        warn('请先收起一件景物，腾出空地。')
        return
      }
      scene.placing = keyId === 'place' ? { kind: arg as Decor } : { kind: s.decor[+arg]!, from: +arg }
      scene.reset()
      mode('placement')
      return
    }
    case 'remove':
      remove(s, +arg)
      finish('景物已收起，木材放回仓库。')
      return
    case 'at': {
      const p = scene.placing
      if (p && place(s, p.kind, +arg, p.from)) finish(kinds[p.kind].name + '安置好了。', 'build')
      else finish('这个位置已有景物。')
      return
    }
    case 'rename': {
      const name = value('islandName')
      if (!name) return warn('请给岛屿取一个名字。')
      s.name = name
      canvas.setAttribute('aria-label', name + ' · 轻点建筑与居民互动')
      finish('欢迎回到' + name)
      return
    }
    case 'saveNote': {
      const title = value('title'),
        text = value('body'),
        published = checked('public')
      if (!title || !text) return warn('写好标题和正文，再放入藏书楼。')
      const prev = s.notes.find((n) => n.id === arg)
      if (prev) Object.assign(prev, { title, text, published })
      else s.notes.unshift({ id: crypto.randomUUID(), title, text, published })
      log(s, '整理了藏书楼的书架。')
      changed()
      open('library')
      audio.cue('book')
      return
    }
    case 'deleteNote':
      return ask('dropNote:' + arg, '这页手记将从书架上移除。')
    case 'dropNote':
      cancelDeletion = undefined
      s.notes = s.notes.filter((n) => n.id !== arg)
      changed()
      open('library')
      return
    case 'example': {
      s.draft = '愿往后每一顿热饭，都有人一起吃。祝二位新婚快乐！'
      $<HTMLTextAreaElement>('#blessing').value = s.draft
      save()
      return
    }
    case 'next': {
      if (!storyStep(s, +arg, arg === '2' ? value('signature') : arg === '4' ? value('blessing') : ''))
        return warn('还没有写好，请补上一句话。')
      changed()
      audio.cue(arg === '4' || arg === '2' ? 'jade' : 'book')
      open('story')
      return
    }
    case 'camera':
      mode('camera')
      return
    case 'shoot': {
      if (!camera) return
      audio.cue('photo')
      const p: Photo = {
        id: crypto.randomUUID(),
        at: Date.now(),
        title: s.name + ' · 第' + clock(s).day + '日',
        note: '',
        url: await snapshot(canvas),
        cover: false,
        published: false,
      }
      await savePhoto(p)
      s.taken = true
      log(s, '收下一张岛屿明信片。')
      changed()
      mode('game')
      photos.unshift(p)
      photo(p)
      return
    }
    case 'gallery':
    case 'album':
      await album(keyId === 'gallery')
      return
    case 'photo':
    case 'look': {
      const p = photos.find((p) => p.id === arg)
      if (p && (keyId !== 'look' || p.published)) photo(p, keyId === 'look')
      return
    }
    case 'savePhoto': {
      const p = photos.find((p) => p.id === arg)!
      await savePhoto({
        ...p,
        title: value('title'),
        note: value('body'),
        published: checked('public') || checked('cover'),
        cover: checked('cover'),
      })
      await album()
      return
    }
    case 'deletePhoto':
      return ask('dropPhoto:' + arg, '这张照片将从本地相册移除。')
    case 'dropPhoto':
      await deletePhoto(arg)
      cancelDeletion = undefined
      await album()
      return
    default:
      open(id)
  }
}
function run(id: string) {
  if (!ready || seen.has(id)) return
  seen.add(id)
  act(id)
    .catch((err) => {
      console.error(err)
      warn('操作未完成，请检查浏览器权限和本地空间。')
    })
    .finally(() => seen.delete(id))
}
document.addEventListener('click', (e) => {
  const el = (e.target as Element).closest<HTMLElement>('[data-do]')
  if (el?.dataset.do) run(el.dataset.do)
})
document.addEventListener('input', (e) => {
  const f = e.target as HTMLInputElement
  if (f.id === 'blessing') {
    s.draft = f.value
    save()
  }
  if (screen === 'photo') {
    if (f.id === 'cover' && f.checked) $<HTMLInputElement>('#public').checked = true
    if (f.id === 'public' && !f.checked) $<HTMLInputElement>('#cover').checked = false
  }
})
document.addEventListener('keydown', (e) => {
  if (modal.open || e.metaKey || e.ctrlKey || e.altKey || !ready) return
  if (e.key === 'Escape') run('cancel')
  if (e.key === '0') run('home')
  if (e.key === '+' || e.key === '=') run('plus')
  if (e.key === '-') run('minus')
  if (e.code === 'Space' && !(e.target instanceof HTMLButtonElement)) {
    e.preventDefault()
    run('pause')
  }
})
const pointers = new Map<number, { x: number; y: number }>()
let downX = 0,
  downY = 0,
  drag = false
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  canvas.setPointerCapture(e.pointerId)
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
  drag = pointers.size > 1
  downX = e.clientX
  downY = e.clientY
})
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId),
    x = e.clientX,
    y = e.clientY
  if (!p) {
    canvas.style.cursor = !camera && scene.hit(x, y) ? 'pointer' : 'grab'
    return
  }
  if (pointers.size > 1) {
    const q = [...pointers.values()].find((a) => a !== p)!
    scene.zoom(
      Math.hypot(q.x - x, q.y - y) / Math.max(1, Math.hypot(p.x - q.x, p.y - q.y)),
      (x + q.x) / 2,
      (y + q.y) / 2,
    )
  } else if (drag || Math.hypot(x - downX, y - downY) > 5) {
    drag = true
    scene.dx += x - p.x
    scene.dy += y - p.y
    scene.camera()
    canvas.style.cursor = 'grabbing'
  }
  p.x = x
  p.y = y
})
canvas.addEventListener('pointerup', (e) => {
  if (!pointers.delete(e.pointerId)) return
  if (!drag && !camera) {
    const k = scene.hit(e.clientX, e.clientY)
    if (k) run(k)
  }
  canvas.style.cursor = 'grab'
})
canvas.addEventListener('lostpointercapture', (e) => pointers.delete(e.pointerId))
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault()
    scene.zoom(Math.exp(-e.deltaY * 0.0013), e.clientX, e.clientY)
  },
  { passive: false },
)
let prev = 0
function frame(now: number) {
  requestAnimationFrame(frame)
  if (document.hidden || !ready) return
  if (now - prev < 1000 / 48) return
  const dt = prev ? Math.min(0.2, (now - prev) / 1000) : 0
  prev = now
  const active = !paused && !modal.open && !scene.placing
  if (active) advance(s, dt * s.speed)
  if (lastMinute !== Math.floor(s.seconds)) {
    lastMinute = Math.floor(s.seconds)
    sync()
  }
  if (now - lastSaved > 5000) {
    save()
    lastSaved = now
  }
  scene.held = !active
  scene.update(dt, active)
}
window.addEventListener('pagehide', save)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) save()
  prev = 0
  audio.suspend(document.hidden)
})
window.addEventListener('resize', () => {
  if (ready) scene.resize()
})
async function start() {
  $('#loading').insertAdjacentHTML('afterbegin', item('island'))
  bar.innerHTML = hud(s)
  await scene.load()
  ready = true
  sync(true)
  scene.update(0, true)
  $('#loading').style.opacity = '0'
  setTimeout(() => $('#loading').remove(), 550)
  if (!storageOK) toast('存档不可用，本次为临时游玩。')
  if (s.music) {
    document.addEventListener(
      'pointerdown',
      () => {
        if (s.music) void audio.setEnabled(true)
      },
      { once: true },
    )
  }
  save()
  requestAnimationFrame(frame)
}
start().catch((e) => {
  console.error(e)
  $('#loading span:last-child').textContent = '场景加载失败，请重新打开游戏。'
})
