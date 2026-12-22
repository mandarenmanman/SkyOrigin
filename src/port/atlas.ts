import type { Harbor } from '../net/harbor'
import type { Pane } from '../panels'
import { item, icon, button as btn, esc } from '../ui'
import { arc, zoomAt, legend, markers, type Layer, type Marker, type Point } from './chart'
import ferry from '../assets/cloud-ferry.svg'
import sky from '../assets/sky-summer.png'

const layers: Record<Layer, string> = { all: '全部', favorite: '收藏', visit: '足迹', trade: '商路' }
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n))
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const average = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
function pin(m: Marker, active: boolean) {
  const home = m.state === 'home'
  const note = (m.pin?.unseen ? '新发现 · ' : '') + legend(m)
  const flavor = m.slot % 6
  return `<button type="button" data-do="atlas:focus:${m.key}" data-marker="${m.slot}" class="sky-pin sky-${m.state} zone-${flavor}" aria-pressed="${active}" aria-label="${esc(m.name + '，' + note)}">
    <span class="sky-place">${item('island')}${m.state === 'unknown' ? '<strong>?</strong>' : ''}</span>
    <span class="sky-title">${m.pin?.favorite ? '★ ' : ''}${esc(m.name)}</span>
    <span class="sky-state">${home ? '本岛' : m.status}</span>
    ${m.pin?.unseen ? '<em>新</em>' : ''}</button>`
}
function tools() {
  return `<div class="sky-tools" role="group" aria-label="地图控制">
  <button type="button" data-zoom="in" aria-label="放大云海图">${icon('plus')}</button>
  <button type="button" data-zoom="home" aria-label="回到本岛">${item('compass')}</button>
  <button type="button" data-zoom="out" aria-label="缩小云海图">${icon('minus')}</button></div>`
}
export class Atlas {
  private layer: Layer = 'all'
  private center: Point = { x: 0, y: 0 }
  private zoom = 0
  private selected = ''
  private points: Marker[] = []
  private lastLaunch = ''
  private trip?: { from: Marker; to: Marker; start: number }
  private controller?: AbortController
  private resize?: ResizeObserver
  private frame = 0
  private dirty = false
  clear() {
    this.controller?.abort()
    this.resize?.disconnect()
    cancelAnimationFrame(this.frame)
    this.dirty = false
  }
  pane(h: Harbor, view: string, fresh = false): Pane {
    const [, op, id] = view.split(':')
    if (fresh) {
      if (op === 'layer' && Object.hasOwn(layers, id)) this.layer = id as Layer
      if (op === 'locate' || op === 'home') this.layer = 'all'
      if (!this.selected || op === 'home' || op === 'layer') this.selected = h.me.key
      if (op === 'focus' || op === 'locate') this.selected = id
    }
    const all = (this.points = markers(h, this.layer))
    const point = all.find((m) => m.key === this.selected) ?? all[0]
    const home = point.state === 'home'
    if (fresh) {
      this.selected = point.key
      if (op === 'locate' || op === 'focus') this.center = { x: point.x, y: point.y }
      if (op === 'home' || op === 'layer') {
        this.zoom = 0
        this.center = { x: 0, y: 0 }
      }
    }
    const newOne = all.filter((m) => m.pin?.unseen).at(-1)
    if ((op === 'focus' || op === 'locate') && fresh && !home)
      this.trip = { from: all[0], to: point, start: performance.now() }
    else if (newOne && newOne.key !== this.lastLaunch && this.layer === 'all') {
      this.trip = { from: newOne, to: all[0], start: performance.now() }
      this.lastLaunch = newOne.key
    } else if (fresh) this.trip = undefined
    const remaining = all.length - 1
    const actions = home
      ? btn('port:book', '岛屿名册', 'alt') +
        btn(remaining ? 'port:deck' : 'find:home', remaining ? '来访管理' : '寻找朋友')
      : btn('port:star:' + point.key, point.pin?.favorite ? '取消收藏' : '收藏岛屿', 'alt') +
        btn('port:card:' + point.key, point.state === 'unknown' ? '核对线索' : '岛屿详情')
    return {
      title: '云海图',
      back: 'dock',
      wide: true,
      body: `<div class="atlas-top">
      <div role="group" class="map-layers" aria-label="航线图层">${(Object.keys(layers) as Layer[]).map((l) => `<button type="button" data-do="atlas:layer:${l}" aria-pressed="${this.layer === l}">${layers[l]}</button>`).join('')}</div>
      <div class="sea-key" aria-hidden="true"><i></i>航迹 <i></i>商路 <i></i>线索</div>
      <button type="button" class="map-count" data-do="port:book">${item('scroll')}${remaining} 岛${h.logbook.unread ? ' · ' + h.logbook.unread + ' 新' : ''}</button></div>
      <div class="sea-frame">
      <div class="sea" role="group" aria-label="云海图，可拖动，方向键平移，加减键缩放，数字 0 回到本岛" tabindex="0">
        <canvas aria-hidden="true"></canvas>
        ${all.map((m) => pin(m, m.key === point.key)).join('')}
        <img class="airmail" alt="" hidden src="${ferry}">
      </div>
      <div class="windrose" aria-hidden="true"><i></i>北</div>
      <div class="sea-scale" aria-hidden="true"></div>
      </div>
      <div class="map-foot">
        <div class="map-info"><strong>${esc(point.name)}</strong><small>${home ? (remaining ? '轻点岛屿看详情，拖动或双指缩放。' : this.layer === 'all' ? '第一次远航，请朋友捎来一张名片。' : '本层暂时没有岛屿。') : legend(point)}</small></div>
        ${tools()}
        <div class="map-choices">${actions}</div>
      </div>`,
    }
  }
  mount(motion: boolean) {
    this.clear()
    const sea = document.querySelector<HTMLElement>('.sea')
    if (!sea) return
    this.controller = new AbortController()
    const signal = this.controller.signal
    const points = this.points
    const byKey = new Map(points.map((m) => [m.key, m]))
    const area = sea.parentElement!
    const percent = area.querySelector<HTMLElement>('.sea-scale')!
    const canvas = sea.querySelector('canvas')!,
      ctx = canvas.getContext('2d')!
    const markers = [...sea.querySelectorAll<HTMLButtonElement>('.sky-pin')]
    const ship = sea.querySelector<HTMLImageElement>('.airmail')!
    const image = new Image()
    image.src = sky
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const limitX = Math.max(0, ...points.map((p) => Math.abs(p.x))) + 120
    const limitY = Math.max(0, ...points.map((p) => Math.abs(p.y))) + 110
    let w = 0,
      height = 0,
      dpr = 1,
      base = 1,
      stretch = 1
    const project = (p: Point) => ({
      x: w / 2 + (p.x - this.center.x) * this.zoom,
      y: height / 2 + (p.y - this.center.y) * this.zoom * stretch,
    })
    const render = (time: number) => {
      this.dirty = false
      if (!sea.isConnected || signal.aborted || !w) return
      this.center = { x: clamp(this.center.x, -limitX, limitX), y: clamp(this.center.y, -limitY, limitY) }
      const trip = this.trip
      const t = trip && motion && !reduced.matches ? clamp((time - trip.start) / 1950, 0, 1) : 1
      const z = this.zoom
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.fillStyle = '#5bafce'
      ctx.fillRect(0, 0, w, height)
      if (image.complete && image.naturalWidth) {
        const iw = Math.max(w + 48, height * 0.88)
        ctx.drawImage(
          image,
          (w - iw) / 2 - clamp(this.center.x * 0.07, -24, 24),
          -height * 0.12,
          iw,
          height * 1.2,
        )
      }
      ctx.fillStyle = '#318eae2b'
      ctx.fillRect(0, 0, w, height)
      const coords = points.map(project)
      // A separate cloud layer above the painted sky. A radial clearing follows
      // every actual sighting. No fabricated islands behind the fog.
      const fog = layer(w, height)
      const f = fog.getContext('2d')!
      f.clearRect(0, 0, w, height)
      f.fillStyle = 'rgba(228,239,237,.42)'
      f.fillRect(0, 0, w, height)
      for (let i = 0; i < (w > 650 ? 55 : 24); i++) {
        const x =
          ((((Math.sin(i * 23.93) * 827 - 0.06 * this.center.x) % (w + 230)) + w + 230) % (w + 230)) - 115
        const y =
          ((((i * 137 - 0.09 * this.center.y) % (height + 110)) + (height + 110)) % (height + 110)) - 45
        const size = 55 + ((i * 97) % 104)
        const g = f.createRadialGradient(x, y, 0, x, y, size)
        g.addColorStop(0, '#fff5dc91')
        g.addColorStop(1, '#fffdf300')
        f.fillStyle = g
        f.fillRect(x - size, y - size, size * 2, size * 2)
      }
      f.globalCompositeOperation = 'destination-out'
      coords.forEach((q, i) => {
        const p = points[i]
        const radius =
          Math.max(96, (p.slot ? 190 : 233) * z * Math.sqrt(stretch)) * (p.state === 'unknown' ? 0.72 : 1)
        if (q.x < -radius || q.x > w + radius || q.y < -radius || q.y > height + radius) return
        const r = radius * (p.key === trip?.from.key && p.slot ? 0.35 + 0.65 * Math.min(1, t * 2) : 1)
        const g = f.createRadialGradient(q.x, q.y, 0, q.x, q.y, r)
        g.addColorStop(0.35, '#000')
        g.addColorStop(1, '#0000')
        f.fillStyle = g
        f.fillRect(q.x - r, q.y - r, r * 2, r * 2)
      })
      f.globalCompositeOperation = 'source-over'
      ctx.drawImage(fog, 0, 0)
      const origin = coords[0]
      ctx.save()
      ctx.strokeStyle = '#ffeec99e'
      ctx.lineWidth = 1
      ctx.setLineDash([2, 5])
      const n = Math.min(12, Math.ceil((w + height) / Math.max(1, 180 * z)))
      for (let i = 1; i <= n; i++) {
        ctx.beginPath()
        ctx.ellipse(origin.x, origin.y, 256 * i * z, 175 * i * z * stretch, 0, 0, Math.PI * 2)
        ctx.stroke()
      }
      for (let i = 0; i < 12; i++) {
        const a = (Math.PI * i) / 6
        ctx.beginPath()
        ctx.moveTo(origin.x, origin.y)
        ctx.lineTo(origin.x + Math.cos(a) * w * 4, origin.y + Math.sin(a) * height * 4)
        ctx.stroke()
      }
      ctx.restore()
      coords.forEach((q, i) => {
        const m = points[i],
          el = markers[i]
        const small = height < 330 || z * stretch < 0.63 || z < base * 0.76
        const size = clamp(z, w < 620 ? 0.73 : 0.65, 1.23)
        const off = q.x < -5 || q.x > w + 5 || q.y < -5 || q.y > height + 5
        el.hidden = off
        if (!off) {
          el.style.transform = `translate3d(${q.x}px,${q.y}px,0) translate(-50%,-50%) scale(${size})`
          el.classList.toggle(
            'distant',
            small ||
              (points.length > 7 && m.key !== this.selected && (m.state === 'known' || q.y > height - 90)),
          )
          el.classList.toggle(
            'fringe',
            m.key !== this.selected && (q.x < 23 || q.x > w - 23 || q.y < 26 || q.y > height - 34),
          )
        }
        if (!i) return
        const hint =
          !m.trade && !m.invited && !m.friend && !m.pin?.visits && m.state !== 'online' && m.state !== 'open'
        if (hint && points.length > 7 && !m.pin?.unseen && m.key !== this.selected && m.via !== this.selected)
          return
        const via = hint && m.via ? byKey.get(m.via) : undefined
        const a = via ? project(via) : origin
        const control = arc(a, q, 0.5)
        const mid = average(a, q)
        ctx.lineCap = 'round'
        ctx.setLineDash(hint ? [1, 7] : m.trade ? [9, 4] : [5, 4])
        ctx.beginPath()
        ctx.moveTo(a.x, a.y)
        ctx.quadraticCurveTo(mid.x, control.y * 2 - mid.y, q.x, q.y)
        ctx.strokeStyle = '#fff2cebb'
        ctx.lineWidth = m.trade ? 5 : 3
        ctx.stroke()
        ctx.strokeStyle = hint ? '#46647e' : m.trade ? '#ac4e17' : '#135850'
        ctx.lineWidth = m.trade ? 3 : 1.8
        ctx.stroke()
      })
      ship.hidden = true
      if (trip && t < 1) {
        const a = project(trip.from),
          b = project(trip.to)
        const point = arc(a, b, t * t * (3 - 2 * t))
        ship.hidden = false
        ship.style.transform = `translate(${point.x}px,${point.y - 39}px) translate(-50%,-50%) scaleX(${a.x > b.x ? -1 : 1}) rotate(${(t - 0.5) * 15}deg)`
        ship.style.opacity = String(Math.min(1, (1 - t) * 5))
        paint()
      }
      percent.textContent = Math.round((z / base) * 100) + '%'
    }
    const paint = () => {
      if (signal.aborted || this.dirty) return
      this.dirty = true
      this.frame = requestAnimationFrame(render)
    }
    const reset = () => {
      this.center = { x: 0, y: 0 }
      this.zoom = base
      paint()
    }
    const size = () => {
      w = sea.clientWidth
      height = sea.clientHeight
      if (!height || !w) return
      dpr = Math.min(devicePixelRatio, 2)
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(height * dpr)
      const previous = base
      base =
        points.length === 1
          ? clamp(Math.min(w / 390, height / 370), 0.7, 1.16)
          : clamp(Math.min(w / 682, height / 493), 0.38, 1.12)
      stretch = clamp(height / (base * (w < 620 ? 525 : 530)), height < 330 ? 1.32 : 1, 2.25)
      if (this.zoom && Math.abs(previous - this.zoom) < 0.00001) this.zoom = base
      this.zoom = this.zoom || base
      paint()
    }
    this.resize = new ResizeObserver(size)
    this.resize.observe(sea)
    image.addEventListener('load', paint, { signal })
    reduced.addEventListener('change', paint, { signal })
    size()
    const change = (factor: number, anchor = { x: 0, y: 0 }) => {
      const before = this.zoom
      this.zoom = clamp(before * factor, 0.32, 2.6)
      this.center = zoomAt(this.center, { x: anchor.x, y: anchor.y / stretch }, before, this.zoom)
      paint()
    }
    for (const button of area.parentElement!.querySelectorAll<HTMLButtonElement>('button[data-zoom]')) {
      button.addEventListener(
        'click',
        () =>
          button.dataset.zoom === 'home' ? reset() : change(button.dataset.zoom === 'in' ? 1.28 : 1 / 1.28),
        { signal },
      )
    }
    sea.addEventListener(
      'keydown',
      (e) => {
        if (e.metaKey || e.altKey || e.ctrlKey) return
        const n = 58 / this.zoom
        switch (e.key) {
          case 'ArrowLeft':
            this.center.x -= n
            break
          case 'ArrowRight':
            this.center.x += n
            break
          case 'ArrowUp':
            this.center.y -= n / stretch
            break
          case 'ArrowDown':
            this.center.y += n / stretch
            break
          case '=':
          case '+':
            change(1.2)
            break
          case '-':
            change(1 / 1.2)
            break
          case '0':
          case 'Home':
            reset()
            break
          default:
            return
        }
        e.preventDefault()
        paint()
      },
      { signal },
    )
    const point = (e: MouseEvent) => {
      const r = sea.getBoundingClientRect()
      return { x: e.clientX - r.left - w / 2, y: e.clientY - r.top - height / 2 }
    }
    sea.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey) return
        e.preventDefault()
        change(Math.exp(-clamp(e.deltaY, -200, 200) * 0.002), point(e))
      },
      { passive: false, signal },
    )
    const pointers = new Map<number, Point>()
    let start = { x: 0, y: 0 },
      drag = false
    sea.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== 0 || pointers.size >= 2) return
        if (!pointers.size) {
          start = point(e)
          drag = false
        } else drag = true
        pointers.set(e.pointerId, point(e))
        const target = (e.target as Element).closest('button') ?? sea
        target.setPointerCapture(e.pointerId)
      },
      { signal },
    )
    sea.addEventListener(
      'pointermove',
      (e) => {
        const last = pointers.get(e.pointerId)
        if (!last) return
        const now = point(e)
        if (!drag && distance(start, now) < 6) return
        drag = true
        sea.classList.add('dragging')
        const other = [...pointers].find(([id]) => id !== e.pointerId)?.[1]
        const prev = other ? average(other, last) : last
        const here = other ? average(other, now) : now
        if (other) change(distance(other, now) / Math.max(1, distance(other, last)), prev)
        this.center.x -= (here.x - prev.x) / this.zoom
        this.center.y -= (here.y - prev.y) / (this.zoom * stretch)
        pointers.set(e.pointerId, now)
        paint()
      },
      { signal },
    )
    const finish = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
      if (!pointers.size) sea.classList.remove('dragging')
    }
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      sea.addEventListener(type, finish, { signal })
    sea.addEventListener(
      'click',
      (e) => {
        if (drag && e.detail) {
          e.preventDefault()
          e.stopPropagation()
        }
      },
      { capture: true, signal },
    )
    sea.addEventListener(
      'focusin',
      (e) => {
        const i = markers.indexOf(e.target as HTMLButtonElement)
        if (i < 0 || !(e.target as Element).matches(':focus-visible')) return
        const q = project(points[i])
        if (q.x < 76 || q.y < 70 || q.x > w - 76 || q.y > height - 70) {
          this.center = { x: points[i].x, y: points[i].y }
          paint()
        }
      },
      { signal },
    )
  }
}
let fog: HTMLCanvasElement | undefined
function layer(w: number, h: number) {
  fog ??= document.createElement('canvas')
  if (fog.width !== w || fog.height !== h) {
    fog.width = w
    fog.height = h
  }
  return fog
}
