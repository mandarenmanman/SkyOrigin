export type Decor = 'peach' | 'lantern' | 'pavilion' | 'flowers'
type Context = CanvasRenderingContext2D
type Paint = string | CanvasGradient

// Stipple, tiles and joinery are painted once. Each placed copy gets its own moving details.
const pictures = new Map<Decor, HTMLCanvasElement>()

function paint(ctx: Context, kind: Decor) {
  let seed = 372
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  function path(d: string, fill: Paint, stroke = '', width = 0.85) {
    const shape = new Path2D(d)
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(shape)
    }
    if (stroke) {
      ctx.lineWidth = width
      ctx.strokeStyle = stroke
      ctx.stroke(shape)
    }
  }
  function dab(x: number, y: number, rx: number, ry: number, color: Paint, a = 0) {
    ctx.beginPath()
    ctx.ellipse(x, y, rx, ry, a, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  function wash(top: number, bottom: number, ...colors: string[]) {
    const g = ctx.createLinearGradient(0, top, 0, bottom)
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c))
    return g
  }
  function bothSides(fn: () => void) {
    fn()
    ctx.save()
    ctx.scale(-1, 1)
    fn()
    ctx.restore()
  }
  function tuft(x: number, y: number, size: number) {
    for (let i = 0; i < 9; i++) {
      const a = rand() * 2.6 - 1.3,
        r = (0.28 + rand() * 0.5) * size
      dab(x + Math.sin(a) * r, y - Math.cos(a) * r, r * 0.32, r, ['#39602d', '#61882b', '#a9b52f'][i % 3], a)
    }
    dab(x - size * 0.4, y - size * 0.55, size * 0.14, size * 0.55, '#e7de49', -0.58)
  }
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const w = { peach: 26, lantern: 21, pavilion: 54, flowers: 39 }[kind]
  dab(7, -2, w + 5, 6, '#4647273d')
  dab(0, -1, w * 0.83, 4, '#372f3566')

  if (kind === 'peach') {
    // Three loose tiers around a forked, sunlit trunk.
    const sprays = [
      [-43, -59],
      [-38, -68],
      [-29, -61],
      [-23, -71],
      [-17, -77],
      [-31, -82],
      [-15, -65],
      [-9, -82],
      [0, -92],
      [8, -82],
      [19, -87],
      [26, -76],
      [35, -79],
      [42, -68],
      [31, -61],
      [18, -64],
      [7, -72],
      [0, -59],
      [12, -51],
      [23, -54],
      [-8, -51],
      [-24, -52],
    ]
    for (const [x, y] of sprays) {
      const root = x < -15 ? -13 : x > 15 ? 18 : 4
      const fork = x * 0.75 + 3 * rand(),
        elbow = y * 0.71
      path(`M2 -30 Q${root} -46 ${fork} ${elbow} L${x - 5} ${y + 4} L${x} ${y - 7}`, '', '#5e3540', 1.8)
      path(`M${fork} ${elbow} Q${x + 5} ${elbow - 3} ${x + 8} ${y - 3}`, '', '#754033', 1)
      dab(x, y, 10, 6, '#b85162')
    }
    path(
      'M-22 1 Q-10 -6 -9 -18 C-10 -25 4 -33 -5 -41 L-24 -57 Q-10 -48 0 -46 L-9 -69 L6 -50 L8 -77 L11 -49 L28 -61 L15 -44 L33 -51 Q17 -38 11 -37 C15 -23 -10 -20 2 -8 L16 1 L1 -3 L6 2 L-6 -2 L-11 3 L-10 -5Z',
      wash(-60, 1, '#694034', '#47323b', '#a56643', '#684732'),
      '#4c3441',
      1.4,
    )
    path('M-19 0 Q-10 -4 -8 -17 C-7 -28 10 -31 -3 -42 Q11 -38 4 -30 Q-7 -19 -4 -12 L-8 -5Z', '#dc975c')
    path(
      'M-17 -1 C0 -14 -14 -17 2 -29 M-5 -7 Q0 1 -1 -3 M-18 -52 L0 -43 L-6 -61 M8 -52 L9 -66 M12 -45 L22 -54',
      '',
      '#e8bc82',
      1.3,
    )
    path('M-8 -6 Q3 -10 -3 -19 M0 -19 Q15 -28 9 -36 M-3 -15 Q-2 -6 7 -4', '', '#543848', 1.15)
    for (const [x, y] of sprays) {
      for (let n = 0; n < 37; n++) {
        const row = n / 37,
          a = rand() * Math.PI * 2,
          r = Math.sqrt(rand())
        const px = x + 10.8 * Math.sin(a) * r - row * 2
        const py = y + 6.6 * Math.cos(a) * r + 3.2 - row * 7
        const color = ['#974552', '#b45461', '#cc6770', '#e37b7f', '#f79495', '#ffacad', '#ffc7b8'][
          Math.floor(row * 7)
        ]
        dab(px, py, 1.65 + rand() * 2.3, 1.25 + rand() * 1.6, color, a)
        if (n % 9 === 0) dab(px + 1.2, py + 1.3, 1.12, 0.88, '#ffdfc7')
      }
    }
    tuft(-15, 1, 5)
    tuft(12, 0, 6)
    for (let i = 0; i < 46; i++)
      dab(rand() * 55 - 27, rand() * 8 - 4, 0.5 + rand(), 0.6, i % 2 ? '#ff86ab' : '#ffe4dc', rand())
  }

  if (kind === 'flowers') {
    dab(0, -7, 39, 9, '#506927')
    for (let i = 0; i < 48; i++) {
      const x = rand() * 72 - 36
      tuft(x, -10 + i / 4, 5 + (9 - Math.abs(x) * 0.16) * rand())
    }
    const petals = [
      ['#b35367', '#f58db0', '#fff4d7'],
      ['#81305a', '#ec4a82', '#ff9aaa'],
      ['#614382', '#9984f8', '#e9d6ff'],
      ['#b97f14', '#ffc82f', '#fff589'],
    ]
    for (const [x, y, k] of [
      [-30, -17, 0],
      [-14, -23, 1],
      [2, -31, 0],
      [14, -24, 2],
      [28, -16, 3],
      [4, -13, 1],
      [-20, -9, 3],
      [24, -8, 0],
    ]) {
      for (let i = 0; i < 18; i++) {
        const px = x + rand() * 18 - 9,
          py = y + rand() * 14 - 7
        path(`M${px} ${py} L${px * 0.9} -5`, '', '#587631', 0.75)
        dab(px, py, 2.85, 2.22, petals[k][0])
        for (let n = 0; n < 5; n++) {
          const a = n * Math.PI * 0.4
          dab(px + 1.8 * Math.sin(a), py - 1.5 * Math.cos(a), 1.2, 1.32, petals[k][n < 2 ? 2 : 1], a)
        }
        dab(px, py, 0.9, 0.86, '#ffda4e')
      }
    }
    for (let x = -34; x <= 34; x += 5) tuft(x, 1, 3 + rand() * 3)
  }

  if (kind === 'lantern') {
    const stone = wash(-26, 1, '#58637b', '#e5cca0', '#aaa994', '#686979')
    path(
      'M-15 -2 L-15 -6 L-10 -7 L-6 -21 L-13 -24 L-14 -28 L14 -28 L12 -24 L6 -21 L10 -7 L15 -6 L15 -2 Q1 3 -15 -2Z',
      stone,
      '#5c5360',
    )
    path('M-15 -5 L4 -3 L15 -6 L5 -9 L-9 -9Z M-13 -26 L4 -23 L13 -26 L10 -28 L-12 -28Z', '#fff0bd')
    path('M4 -23 L12 -24 L6 -21 L10 -7 L4 -8Z M4 -3 L15 -6 L15 -2 L4 1Z', '#6f6f83')
    path('M-8 -19 L-10 -9 M-13 -4 L-2 -3', '', '#fff4c7', 1.6)
    path(
      'M-11 -46 L11 -46 L11 -29 L4 -26 L-11 -29Z',
      wash(-46, -26, '#904d25', '#ffa12c', '#fff8b1', '#ffd462'),
      '#4c3e49',
      2,
    )
    path('M-5 -43 L-5 -28 M4 -44 L4 -27 M-10 -36 L4 -35 L10 -37', '', '#985432', 1.7)
    path(
      'M-20 -48 Q-9 -46 -3 -57 L3 -57 Q9 -47 20 -49 L16 -43 L4 -41 L-16 -43Z',
      wash(-57, -41, '#e3d7b7', '#7f8ea4', '#526680', '#464053'),
      '#424861',
    )
    path('M-20 -48 Q-12 -44 3 -46 L1 -56 M3 -46 L17 -48', '', '#ffe398', 1.4)
    path('M-5 -56 Q-5 -60 0 -65 Q7 -59 4 -56Z', wash(-65, -56, '#fff6c5', '#ce923f', '#704533'), '#735238')
    tuft(-12, 1, 5)
    tuft(14, 0, 4)
  }

  if (kind === 'pavilion') {
    const stone = wash(-15, 0, '#fff2ca', '#b09780', '#fff4cf', '#a49084')
    const wood = wash(-58, -10, '#3a242d', '#94262a', '#d34829', '#8b2f26')
    path('M-49 -8 L-49 -15 L49 -15 L49 -8 L33 -3 H-33Z', stone, '#5d5060')
    path('M-49 -15 L-30 -23 L30 -23 L49 -15 L33 -10 H-33Z', '#ffe7b5', '#905f45')
    path('M-39 -17 L-24 -21 H33 L39 -16 L26 -12 L-30 -13Z', '#7f4144')
    path('M-15 -10 H15 L21 -1 H-21Z', stone, '#835740')
    path('M-17 -7 H17 M-19 -4 H19 M-21 -1 H21', '', '#fff3c1', 1.3)
    bothSides(() => {
      for (const [x, y] of [
        [26, -18],
        [43, -13],
        [30, -9],
      ]) {
        path(`M${x - 3} -56 H${x + 3} V${y} H${x - 3}Z`, wood, '#51262d', 1)
        path(`M${x - 2} -44 V${y - 4}`, '', '#ff8145', 1.4)
        path(`M${x - 3} ${y - 4} h6 M${x - 3} -46 h6 M${x - 5} -50 h10`, '', '#ebad53', 1.7)
        path(`M${x - 4} ${y - 3} h8 v4 h-8Z`, '#e0c19c', '#78584a')
      }
      for (let x = 16; x < 45; x += 5) path(`M${x} -22 V${x > 30 ? -14 : -11}`, '', '#803531', 2.1)
      path('M13 -22 H31 L44 -25 M14 -15 H31 L43 -19', '', '#84352b', 3.4)
      path('M13 -23 H31 L44 -26 M14 -16 H31 L43 -20', '', '#f19c46', 1.2)
      path('M14 -12 V-24', '', '#71251d', 3)
      dab(14, -25, 2, 2, '#ffcf6f')
    })
    path('M-57 -62 H57 L45 -52 L28 -49 H-28 L-45 -52Z', wood, '#542430')
    path('M-50 -56 L-29 -53 H29 L50 -56', '', '#ffca60', 1.6)
    const tile = wash(-95, -55, '#1d364f', '#11516c', '#197a88', '#50bed1')
    path(
      'M-65 -71 Q-36 -63 0 -96 Q35 -65 65 -71 L59 -63 L34 -55 Q0 -51 -34 -55 L-59 -63Z',
      tile,
      '#30384d',
      1.5,
    )
    bothSides(() => {
      path('M0 -93 Q16 -70 35 -59 L58 -67 Q38 -59 0 -93Z', '#185269')
      for (let i = 1; i <= 17; i++) {
        const x = i * 3.4,
          y = -56 - Math.max(0, x - 34) * 0.35 - i * 0.13
        const rib = `M${i * 0.42} ${-90 + i * 0.7} Q${x * 0.5} ${y - 5} ${x} ${y}`
        path(rib, '', '#0c3a59', 2.55)
        path(rib, '', i % 2 ? '#83d5ca' : '#3db6bf', 1.2)
        dab(x, y + 1, 1.3, 1.25, '#ffe48c')
      }
      for (const edge of [
        'M0 -93 Q39 -60 64 -71 Q64 -74 60 -74',
        'M0 -94 Q19 -62 36 -61 Q42 -63 38 -67',
        'M0 -54 Q43 -53 61 -65 L65 -71',
      ]) {
        path(edge, '', '#5a372c', 3.75)
        path(edge, '', '#dc8932', 2.6)
        ctx.save()
        ctx.translate(-0.4, -0.85)
        path(edge, '', '#ffe895', 1.35)
        ctx.restore()
      }
      dab(37, -47, 4.4, 5.6, wash(-53, -41, '#ffce57', '#f34d22', '#ac2525'))
      path('M33 -52 H41 M35 -41 H39 M37 -41 L37 -37', '', '#fbb143', 1.2)
    })
    path(
      'M-7 -91 Q-3 -93 -4 -98 L0 -105 L5 -98 Q3 -94 7 -91Z',
      wash(-105, -91, '#fff4a0', '#edaa34', '#ac6229'),
      '#66422c',
    )
    path('M-6 -93 H6 M-2 -98 L0 -103', '', '#ffeb77', 1.6)
    tuft(-42, -3, 5)
    tuft(39, -3, 7)
  }
}

/** Decor positions are measured at ground level, in the same world units as the island. */
export function drawDecor(
  ctx: Context,
  kind: Decor,
  x: number,
  y: number,
  scale: number,
  time: number,
): void {
  if (scale <= 0) return
  let picture = pictures.get(kind)
  if (!picture && typeof document !== 'undefined') {
    const canvas = document.createElement('canvas')
    canvas.width = 144 * 3
    canvas.height = 122 * 3
    const layer = canvas.getContext('2d')
    if (layer) {
      layer.scale(3, 3)
      layer.translate(72, 113)
      paint(layer, kind)
      pictures.set(kind, canvas)
      picture = canvas
    }
  }
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(scale, scale)
  if (picture) ctx.drawImage(picture, -72, -113, 144, 122)
  else paint(ctx, kind)
  if (kind === 'peach') {
    for (let i = 0; i < 6; i++) {
      const t = (time * 0.22 + i / 6 + Math.abs(x) * 0.007) % 1
      ctx.save()
      ctx.globalAlpha *= Math.sin(Math.PI * t)
      ctx.beginPath()
      ctx.ellipse(
        ((i * 31) % 70) - 23 + 7 * Math.sin(t * 9 + i),
        -65 + 66 * t,
        1.9,
        0.94,
        t * 16,
        0,
        2 * Math.PI,
      )
      ctx.fillStyle = i % 2 ? '#ff84ad' : '#fff0ef'
      ctx.fill()
      ctx.restore()
    }
  } else if (kind === 'lantern') {
    const glow = ctx.createRadialGradient(0, -35, 1, 0, -35, 23 + 2 * Math.sin(time * 3 + x))
    glow.addColorStop(0, '#fff5a8c9')
    glow.addColorStop(0.45, '#ffc14369')
    glow.addColorStop(1, '#ffc14300')
    ctx.fillStyle = glow
    ctx.fillRect(-26, -62, 52, 54)
  }
  ctx.restore()
}
