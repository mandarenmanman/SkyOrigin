import ferryURL from './assets/cloud-ferry.svg'
import islandURL from './assets/qiyun-summer.png'
import skyURL from './assets/sky-summer.png'
import { drawResident } from './residents'
import { drawDecor, type Decor } from './decor'
import { tickWalk, type Visitor } from './walk'
import { clock, roles, untilRipe, growTime, type Island, type Role } from './state'

const W = 1672,
  H = 941
const TAU = 2 * Math.PI,
  { sin, cos, min, max, abs, floor } = Math
const clamp = (x: number, l: number, h: number) => max(l, min(x, h))
type Point = [number, number]
type Box = [number, number, number, number]
type C = CanvasRenderingContext2D
export const slots: Point[] = [
  [531, 484],
  [838, 580],
  [1007, 391],
  [698, 364],
  [961, 541],
  [599, 613],
  [567, 333],
  [1130, 510],
]
export const sites: Record<string, { name: string; point: Point; box: Box }> = {
  library: { name: '藏书楼', point: [873, 169], box: [682, 47, 1102, 314] },
  field: { name: '麦田', point: [316, 448], box: [106, 395, 532, 546] },
  oven: { name: '烘焙坊', point: [340, 280], box: [200, 231, 482, 395] },
  mill: { name: '水磨坊', point: [1388, 287], box: [1240, 242, 1540, 443] },
  dock: { name: '云港', point: [317, 694], box: [147, 607, 513, 797] },
  tree: { name: '古树', point: [534, 143], box: [361, 52, 682, 283] },
}
// Paths follow the strata and the curve of the painted stone paths.
type Stop = [number, number, number?]
const routes: Record<Role, Stop[]> = {
  farmer: [
    [466, 520, 4],
    [536, 536],
    [691, 517],
    [760, 472],
    [706, 449, 1],
    [566, 436],
    [522, 409, 2],
    [619, 436],
    [740, 458],
    [692, 520],
    [511, 566],
    [447, 614, 3],
    [520, 561],
    [568, 545],
  ],
  miller: [
    [1303, 404, 5],
    [1234, 452],
    [1215, 465],
    [1162, 494],
    [1013, 444],
    [920, 424, 4],
    [988, 427],
    [1103, 481],
    [1162, 495],
    [1232, 459],
    [1259, 436],
  ],
  baker: [
    [489, 410, 3],
    [611, 444],
    [731, 440],
    [827, 417, 3],
    [852, 362],
    [860, 307, 2],
    [829, 382],
    [794, 412],
    [718, 420],
    [632, 443],
  ],
}
const phases = [7, 6, 9]
function walkers(role: Role, t: number) {
  const r = routes[role],
    speed = 33
  const times = r.map(([x, y, wait = 0], i) => {
    const [b, d] = r[(i + 1) % r.length]
    return wait + Math.hypot(b - x, 1.48 * (d - y)) / speed
  })
  let u = t % times.reduce((a, b) => a + b, 0)
  let i = 0
  while (u > times[i] && i < r.length - 1) u -= times[i++]
  const [x, y, w = 0] = r[i],
    [a, b] = r[(i + 1) % r.length]
  const p = clamp((u - w) / (times[i] - w), 0, 1)
  return {
    x: x + (a - x) * p,
    y: y + (b - y) * p,
    dir: (a >= x ? 1 : -1) as 1 | -1,
    back: b - y < -15 && abs(b - y) * 1.3 > abs(a - x) && u > w,
    mode: u < w ? (i === 0 ? 'work' : 'idle') : 'walk',
  } as const
}
function random(i: number) {
  const v = sin((i + 89) * 437.23) * 58549.23
  return v - floor(v)
}
function ellipse(c: C, x: number, y: number, w: number, h: number, fill: string) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, TAU)
  c.fill()
}
function glow(c: C, x: number, y: number, r: number, color: string) {
  const g = c.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, 'rgba(255,244,188,0)')
  c.fillStyle = g
  c.fillRect(x - r, y - r, r * 2, r * 2)
}
async function source(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}
// Feather the edges of the background plate against an independent, camera-sized sky layer.
function backdrop(img: HTMLImageElement) {
  const layer = document.createElement('canvas')
  layer.width = img.naturalWidth
  layer.height = img.naturalHeight
  const c = layer.getContext('2d')!
  c.scale(layer.width / W, layer.height / H)
  c.drawImage(img, 0, 0, W, H)
  c.globalCompositeOperation = 'destination-in'
  for (const [x, y, u, v] of [
    [0, 0, 58, 0],
    [W, 0, W - 54, 0],
    [0, 0, 0, 20],
    [0, H, 0, H - 130],
  ]) {
    const fade = c.createLinearGradient(x, y, u, v)
    fade.addColorStop(0, 'transparent')
    fade.addColorStop(1, 'black')
    c.fillStyle = fade
    c.fillRect(0, 0, W, H)
  }
  c.globalCompositeOperation = 'destination-out'
  for (const [x, y, rx, ry] of [
    [0, 0, 562, 352],
    [W, 0, 722, 353],
    [176, 941, 406, 319],
    [1551, 941, 445, 319],
  ]) {
    c.save()
    c.translate(x, y)
    c.scale(rx, ry)
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1)
    g.addColorStop(0, 'black')
    g.addColorStop(0.39, '#0006')
    g.addColorStop(1, 'transparent')
    c.fillStyle = g
    c.fillRect(-1, -1, 2, 2)
    c.restore()
  }
  return layer
}

export class Scene {
  canvas: HTMLCanvasElement
  c: C
  s: Island
  ferry!: HTMLImageElement
  sky!: HTMLImageElement
  land!: HTMLCanvasElement
  w = 0
  h = 0
  dpr = 1
  base = 1
  x = 0
  y = 0
  z = 1
  dx = 0
  dy = 0
  wind = 0
  npc = [0, 0, 0]
  wheel = 0
  held = false
  placing?: { kind: Decor; from?: number }
  hits: { id: string; x: number; y: number; r: number }[] = []
  guests: Visitor[] = []
  hideGuests = false
  pins: HTMLElement
  dirty = true
  constructor(canvas: HTMLCanvasElement, pins: HTMLElement, s: Island) {
    this.canvas = canvas
    this.c = canvas.getContext('2d', { alpha: false })!
    this.pins = pins
    this.s = s
  }
  async load() {
    const [sky, land, ferry] = await Promise.all([source(skyURL), source(islandURL), source(ferryURL)])
    this.ferry = ferry
    this.sky = sky
    this.land = backdrop(land)
    this.resize()
  }
  get scale() {
    return this.base * this.z
  }
  resize() {
    this.w = this.canvas.clientWidth
    this.h = this.canvas.clientHeight
    this.dpr = min(2, devicePixelRatio, 2560 / this.w)
    this.canvas.width = Math.round(this.w * this.dpr)
    this.canvas.height = Math.round(this.h * this.dpr)
    const avail = this.h - min(88, this.h * 0.098)
    this.base = max(min(this.w / 1710, avail / 949), min((avail * 0.75) / 941, this.w / 1410))
    this.camera()
  }
  camera() {
    const k = this.scale
    const extraX = max(0, (W * k - this.w) / 2 + this.w * 0.1),
      extraY = max(0, (H * k - this.h) / 2 + this.h * 0.15)
    this.dx = clamp(this.dx, -extraX, extraX)
    this.dy = clamp(this.dy, -extraY, extraY)
    this.x = (this.w - W * k) / 2 + this.dx
    this.y = this.h * 0.532 - 445 * k + this.dy
    this.dirty = true
    for (const el of this.pins.querySelectorAll<HTMLElement>('[data-x]')) {
      el.style.left = this.x + Number(el.dataset.x) * k + 'px'
      el.style.top = this.y + Number(el.dataset.y) * k + 'px'
    }
  }
  zoom(factor: number, u = this.w / 2, v = this.h * 0.532) {
    const px = (u - this.x) / this.scale,
      py = (v - this.y) / this.scale
    this.z = clamp(this.z * factor, 0.72, 3.2)
    this.dx = u - this.w / 2 - (px - W / 2) * this.scale
    this.dy = v - this.h * 0.532 - (py - 445) * this.scale
    this.camera()
  }
  reset() {
    this.z = 1
    this.dx = this.dy = 0
    this.camera()
  }
  focus(px: number, py: number, zoom = 1.55) {
    this.z = zoom
    this.dx = (W / 2 - px) * this.scale
    this.dy = (445 - py) * this.scale
    this.camera()
  }
  hit(cx: number, cy: number) {
    const x = (cx - this.x) / this.scale,
      y = (cy - this.y) / this.scale
    if (this.placing) return ''
    for (const h of this.hits) {
      if (Math.hypot(x - h.x, y - h.y) < max(h.r, 20 / this.scale)) return h.id
    }
    for (const [
      key,
      {
        box: [l, t, r, b],
      },
    ] of Object.entries(sites)) {
      if (x >= l && y >= t && x <= r && y <= b) return key
    }
    return ''
  }
  update(dt: number, running: boolean) {
    for (const guest of this.guests)
      if (guest.path?.length) {
        tickWalk(guest, dt)
        this.dirty = true
      }
    if (running) {
      if (this.s.motion) this.wind += dt
      roles.forEach((r, i) => {
        if (this.s.work[r]) this.npc[i] += dt * this.s.speed
      })
      if (this.s.repaired && this.s.motion && this.s.drySince === null)
        this.wheel += dt * Math.sqrt(this.s.speed) * 0.63
    }
    if (this.land && (!this.held || this.dirty)) {
      this.draw()
      this.dirty = false
    }
  }
  draw() {
    const c = this.c,
      k = this.scale,
      t = this.wind
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    const sw = max(this.w * 1.08, min(this.w * 1.36, this.h * 1.77))
    const drift = clamp(sin(t * 0.041) * 29 - this.dx * 0.035, (this.w - sw) / 2, (sw - this.w) / 2)
    c.drawImage(this.sky, (this.w - sw) * 0.5 + drift, 0, sw, this.h)
    const g = c.createLinearGradient(0, this.y - 240 * k, 0, this.y + 180 * k)
    g.addColorStop(0, '#2978bb00')
    g.addColorStop(0.55, '#2a7abd84')
    g.addColorStop(1, '#a0ddec00')
    c.fillStyle = g
    c.fillRect(0, 0, this.w, this.h)
    c.save()
    c.translate(this.x, this.y)
    c.scale(k, k)
    c.drawImage(this.land, 0, 0, W, H)
    if (this.s.repaired) this.millWheel(c)
    this.water(c, t)
    this.field(c, t)
    this.hits = []
    if (this.ferry) {
      const level = this.s.freight?.level ?? 0
      const width = 123 + level * 17
      const y = 660 + Math.sin(t * 0.9) * 4
      c.save()
      c.translate(146, y)
      c.rotate(0.035 * Math.sin(t * 0.76))
      c.drawImage(this.ferry, -width * 0.64, -width * 0.45, width, width * 0.66)
      c.restore()
      if (level) {
        for (let j = 0; j < level; j++) {
          const x = 236 + j * 29
          c.fillStyle = '#8b421f'
          c.strokeStyle = '#63331e'
          c.lineWidth = 2
          c.fillRect(x, 742 - j * 12, 26, 24)
          c.strokeRect(x, 742 - j * 12, 26, 24)
          c.fillStyle = '#e6a455'
          c.fillRect(x, 742 - j * 12, 26, 6)
          c.fillRect(x + 10, 742 - j * 12, 5, 24)
        }
      }
      this.hits.push({ x: 134, y: y - 14, id: 'dock', r: width * 0.47 })
    }
    const objects: { y: number; paint: () => void }[] = []
    for (const [i, d] of Object.entries(this.s.decor)) {
      if (!d) continue
      const [x, y] = slots[+i]
      objects.push({
        y,
        paint: () => {
          drawDecor(c, d, x, y, 1, t)
          const h = d === 'flowers' ? 22 : d === 'lantern' ? 34 : 56
          this.hits.push({ x, y: y - h, id: 'decor:' + i, r: h + 6 })
        },
      })
    }
    roles.forEach((r, i) => {
      const gathering = this.s.drySince !== null && r !== 'baker'
      const { x, y, dir, mode, back } = walkers(
        gathering ? 'farmer' : r,
        this.npc[i] + phases[i] + (gathering && r === 'miller' ? 13 : 0),
      )
      const h = clamp(59 + (y - 410) * 0.042, 54, 68) * clamp(0.46 / this.base, 1, 1.3)
      objects.push({
        y,
        paint: () => {
          drawResident(
            c,
            r,
            x,
            y,
            h,
            dir,
            (this.s.work[r] ? this.npc[i] : t) + i * 1.75,
            this.s.work[r] ? mode : 'idle',
            back,
          )
          this.hits.unshift({ x, y: y - h * 0.5, id: 'resident:' + r, r: h * 0.62 })
        },
      })
    })
    if (!this.hideGuests)
      for (const guest of this.guests) {
        const { x, y } = guest
        objects.push({
          y,
          paint: () => {
            c.save()
            const moving = !!guest.path?.length
            drawResident(
              c,
              'farmer',
              x,
              y,
              66,
              guest.direction ?? 1,
              moving ? (guest.time ?? 0) : t,
              moving ? 'walk' : 'idle',
              !!guest.back && moving,
            )
            c.font = 'bold 17px "Microsoft YaHei", sans-serif'
            c.textAlign = 'center'
            const label = guest.name.slice(0, 12)
            const w = c.measureText(label).width + 24
            c.fillStyle = '#214e48ee'
            c.beginPath()
            c.roundRect(x - w / 2, y - 101, w, 28, 14)
            c.fill()
            c.fillStyle = '#fff4c7'
            c.fillText(label, x, y - 81)
            c.restore()
          },
        })
      }
    objects.sort((a, b) => a.y - b.y).forEach((o) => o.paint())
    this.light(c, t)
    this.air(c, t)
    c.restore()
  }
  millWheel(c: C) {
    c.save()
    c.translate(1496, 390)
    c.transform(0.68, -0.18, -0.12, 1, 0, 0)
    const inner = c.createLinearGradient(-40, -55, 45, 60)
    inner.addColorStop(0, '#2f2a20')
    inner.addColorStop(0.55, '#4c3725')
    inner.addColorStop(1, '#35555c')
    c.fillStyle = inner
    c.beginPath()
    c.arc(0, 0, 53, 0, TAU)
    c.fill()
    c.rotate(-this.wheel)
    for (let i = 0; i < 16; i++) {
      c.rotate(TAU / 16)
      c.fillStyle = '#492821'
      c.fillRect(-4, 4, 8, 47)
      c.fillStyle = '#aa6f38'
      c.fillRect(-2.9, 4, 5.6, 47)
      c.fillStyle = '#efb66c'
      c.fillRect(-2.5, 8, 1.6, 39)
      c.fillStyle = '#744121'
      c.fillRect(-8, 48, 16, 8)
      c.fillStyle = '#ca925a'
      c.fillRect(-8, 46, 16, 5)
      c.fillStyle = '#ffe195'
      c.fillRect(-7, 48, 2, 2)
    }
    for (const [r, color] of [
      [13, '#522c1f'],
      [11, '#e5ab67'],
      [8, '#855231'],
      [4, '#30292a'],
    ] as const)
      ellipse(c, 0, 0, r, r, color)
    c.restore()
  }
  light(c: C, t: number) {
    const minutes = clock(this.s).minutes
    const night = 1 - clamp(min(minutes - 315, 1170 - minutes) / 90, 0, 1)
    const dusk = clamp(1 - abs(minutes - 1070) / 132, 0, 1)
    c.fillStyle = 'rgba(255,133,53,' + dusk * 0.25 + ')'
    c.fillRect(-4000, -3000, 9000, 8000)
    c.fillStyle = 'rgba(13,29,83,' + night * 0.64 + ')'
    c.fillRect(-4000, -3000, 9000, 8000)
    for (const [x, y] of [
      [792, 232],
      [943, 234],
      [1072, 380],
      [697, 353],
      [635, 476],
      [1010, 543],
      [348, 344],
      [1330, 350],
      [354, 605],
      [489, 632],
    ]) {
      c.globalAlpha = 0.1 + night * 0.9
      glow(c, x, y, 38 + sin(t * 3 + x) * 3, '#ffc450')
      glow(c, x, y, 13, '#ffefac')
      c.globalAlpha = 1
    }
    if (night > 0.1) {
      for (let i = 0; i < 46; i++) {
        const x = 1580 * random(i) - 100,
          y = random(99 - i) * 580 + 50
        c.globalAlpha = night * abs(sin(t + x))
        ellipse(c, x, y + sin(t + i) * 15, 1.9, 1.9, '#fff8bd')
      }
      c.globalAlpha = 1
    }
  }
  air(c: C, t: number) {
    // Gusts of blossom petals, wheat motes, distant swallows.
    for (let i = 0; i < 40; i++) {
      const phase = (random(i) * 10 + t * (0.52 + random(i + 33) * 0.48)) % 10
      const source = i % 2 ? 507 : 1184
      const x = source + random(i + 42) * 102 + phase * 32 + sin(phase + i) * 27
      const y = (i % 2 ? 235 : 173) + phase * (24 + random(64 - i) * 14) + sin(phase * 2.7 - i) * 11
      c.save()
      c.translate(x, y)
      c.rotate(sin(phase * 1.6 + i) * 1.5)
      c.globalAlpha = min(1, phase, 10 - phase) * 0.9
      ellipse(c, 0, 0, 3.8, 1.65 * abs(cos(phase * 2 + i)) + 0.5, i % 3 ? '#ffb6c8' : '#fff2f1')
      c.restore()
    }
    // A soft gust lifts loose leaves from the crown, then they drift down.
    for (let i = 0; i < 15; i++) {
      const age = (t + random(i + 28) * 17) % 17
      if (age > 10) continue
      const x = 317 + random(i) * 270 + age * 39 + 14 * sin(2 * age + i)
      const y = 107 + random(i + 63) * 93 + age * 19 + 15 * sin(age * 1.8 + i)
      c.save()
      c.translate(x, y)
      c.rotate(0.85 * sin(age * 2 + i) - 0.23)
      c.scale(1, 0.22 + 0.78 * abs(cos(age * 2.5 + i)))
      c.globalAlpha = min(1, age, 10 - age)
      c.fillStyle = i % 3 === 0 ? '#d8d85d' : '#739946'
      c.beginPath()
      c.moveTo(-5, 0)
      c.quadraticCurveTo(-1, -5, 6, -1)
      c.quadraticCurveTo(1, 4, -5, 0)
      c.fill()
      c.restore()
    }
    c.lineWidth = 1.9
    c.lineCap = 'round'
    for (let j = 0; j < 6; j++) {
      const x = -420 + ((t * 35 + 480 + floor(j / 3) * 1330) % 2500) + (j % 3) * 39
      const y = 120 + sin(t * 0.37 + j) * 13 + (j % 3) * 13
      const f = sin(t * 5 + j) * 6
      c.beginPath()
      c.moveTo(x - 10, y - f)
      c.quadraticCurveTo(x - 4, y - f - 3, x, y)
      c.quadraticCurveTo(x + 5, y - f - 3, x + 10, y - f)
      c.strokeStyle = '#2342609c'
      c.stroke()
    }
    for (let j = 0; j < 25; j++) {
      const x = 138 + random(j + 9) * 396,
        y = 381 + random(j + 50) * 150
      const phase = (random(j) * 6 + t) % 6
      c.globalAlpha = 0.8 * sin((phase / 6) * Math.PI)
      ellipse(c, x + phase * 5, y - 10 * phase, 1.8, 1.8, '#fffbc6')
    }
    c.globalAlpha = 1
  }
  water(c: C, t: number) {
    c.save()
    c.lineCap = 'round'
    for (let i = 0; i < 120; i++) {
      const p = (t * (0.52 + random(i + 61) * 0.55) + random(i)) % 1
      const dx = random(i + 101)
      const x = 1247 + dx * 108 + sin(p * 9 + i) * 2 + p * 6
      const y = 624 + dx * 8 + p * p * 279
      const fade = min(1, p * 4, (1 - p) * 4)
      c.strokeStyle = 'rgba(254,255,239,' + fade * (0.25 + random(i + 97) * 0.55) + ')'
      c.beginPath()
      c.moveTo(x, y)
      c.lineWidth = 0.7 + random(i - 3) * 1.9
      c.lineTo(x + 2 * (1 - p), y + 4 + p * 25)
      c.stroke()
    }
    for (let i = 0; i < 60; i++) {
      const x = i % 2 ? 1436 : 1190,
        y = i % 2 ? 447 : 425
      const p = (t * (1.25 + random(i + 13)) + random(i + 3)) % 1
      ellipse(
        c,
        x + 48 * (random(i) - 0.5) + p * (random(49 - i) * 36 - 15),
        y - 37 * p * (1 - p) + p * 6,
        1.35,
        1 + p,
        '#f8ffffb8',
      )
    }
    for (let i = 0; i < 36; i++) {
      const p = (t * 0.43 + random(26 - i)) % 1
      const x = i % 3 === 0 ? 1256 + 194 * random(i) - p * 85 : 1172 + 69 * random(i) + 42 * p
      const y = i % 3 === 0 ? 449 + 30 * p : 552 + 50 * p
      c.globalAlpha = sin(p * Math.PI)
      ellipse(c, x, y, 8 * random(i - 5) + 2, 0.95, '#ddffff')
    }
    c.restore()
  }
  field(c: C, t: number) {
    const left = untilRipe(this.s)
    c.save()
    c.beginPath()
    c.moveTo(120, 423)
    c.lineTo(263, 389)
    c.lineTo(497, 458)
    c.lineTo(332, 518)
    c.lineTo(118, 446)
    c.closePath()
    c.clip()
    if (left > 0) {
      const p = 1 - left / growTime
      c.globalAlpha = min(1, (1 - p) * 3)
      const soil = c.createLinearGradient(0, 395, 0, 514)
      soil.addColorStop(0, '#b77639dd')
      soil.addColorStop(1, '#86502adb')
      c.fillStyle = soil
      c.fillRect(98, 361, 435, 182)
      for (let j = -3; j < 21; j++) {
        const x = 79 + j * 24,
          y = 441 + j * 8.1
        // Low, sunlit ridges and new shoots follow the angle of the fence.
        for (const [dy, width, color] of [
          [3, 4, '#723f245c'],
          [0, 3, '#ffda8947'],
        ] as const) {
          c.strokeStyle = color
          c.lineWidth = width
          c.beginPath()
          c.moveTo(x, y + dy)
          c.lineTo(x + 229, y - 76 + dy)
          c.stroke()
        }
        for (let i = 0; i < 35; i++) {
          const seed = (j + 5) * 35 + i,
            u = x + i * 6 + random(seed) * 4,
            v = y - i * 2 + random(seed + 36) * 4
          const h = 4 + 14 * p + random(seed + 3) * 3
          c.fillStyle = p > 0.65 ? '#deaf39' : i % 2 ? '#749030' : '#8d9e2f'
          const a = sin(t * 2 + u * 0.05)
          c.beginPath()
          c.moveTo(u, v)
          c.lineTo(u - 4 + a, v - h * 0.8)
          c.lineTo(u + 1, v - h * 0.36)
          c.lineTo(u + 5 + a, v - h)
          c.lineTo(u + 2, v)
          c.fill()
          c.fillStyle = '#fcf384'
          c.fillRect(u, v - h * 0.7, 1.2, h * 0.6)
        }
      }
    }
    c.globalAlpha = 0.3
    for (let i = 0; i < 150; i++) {
      const x = 125 + random(i) * 350,
        y = 390 + random(380 - i) * 112
      c.strokeStyle = left ? '#edff98' : '#fff2af'
      c.lineWidth = 1.4
      c.beginPath()
      c.moveTo(x, y)
      c.lineTo(x + sin(t * 3 + x * 0.035) * 3 + 3, y - 11)
      c.stroke()
    }
    c.restore()
  }
}
