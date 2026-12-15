type Role = 'farmer' | 'miller' | 'baker'
type Paint = string | CanvasGradient

const clothes = {
  farmer: { light: '#abe2bd', mid: '#489e88', dark: '#275659', trim: '#e8a34c', phase: 0 },
  miller: { light: '#add6ec', mid: '#537fa7', dark: '#354664', trim: '#bc5741', phase: 2.3 },
  baker: { light: '#ffdda0', mid: '#ed9a54', dark: '#a54637', trim: '#ac3a30', phase: 4.8 },
}
const ink = '#47322e'
const cream = '#fff1d6'
const gold = '#fbc674'
const shapes = new Map<string, Path2D>()

/** A 100-unit rig, mirrored at the feet. All paths are fixed, animation moves the joints. */
export function drawResident(
  ctx: CanvasRenderingContext2D,
  role: Role,
  x: number,
  y: number,
  height: number,
  facing: 1 | -1,
  time: number,
  action: 'walk' | 'work' | 'idle',
  back = false,
): void {
  if (height <= 0) return
  const farmer = role === 'farmer',
    miller = role === 'miller',
    baker = role === 'baker'
  const { light, mid, dark, trim, phase } = clothes[role]
  const walking = action === 'walk',
    working = action === 'work'
  const stride = time * (miller ? 7.5 : 8.1) + phase
  const swing = walking ? Math.sin(stride) : 0
  const breath = Math.sin(time * 2.3 + phase)
  const cycle = (time * (miller ? 0.52 : 0.66) + phase) % 1
  const effort = working ? Math.sin(cycle * Math.PI) ** 2 : 0
  const lean = (walking ? 0.075 : 0.015) + (miller ? 0.09 : 0) + effort * (baker ? 0.15 : 0.34)
  const hip = 20.5 + 1.45 * swing ** 2 - 3.1 * effort
  const wind = Math.sin(time * 2.25 + phase) * 0.7 + Math.sin(time * 4.1 + phase) * 0.3
  const flutter = Math.sin(time * 4.1 + phase - 0.8)

  function path(d: string, fill: Paint, stroke = ink, weight = 1.8) {
    let shape = shapes.get(d)
    if (!shape) {
      shape = new Path2D(d)
      shapes.set(d, shape)
    }
    if (fill) {
      ctx.fillStyle = fill
      ctx.fill(shape)
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = weight
      ctx.stroke(shape)
    }
  }
  function oval(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    fill: Paint,
    edge = '',
    width = 1.6,
    angle = 0,
  ) {
    ctx.beginPath()
    ctx.ellipse(cx, cy, rx, ry, angle, 0, Math.PI * 2)
    ctx.fillStyle = fill
    ctx.fill()
    if (edge) {
      ctx.strokeStyle = edge
      ctx.lineWidth = width
      ctx.stroke()
    }
  }
  function shade(y1: number, y2: number, top: string, base: string, middle?: string) {
    const gradient = ctx.createLinearGradient(0, y1, 0, y2)
    gradient.addColorStop(0, top)
    if (middle) gradient.addColorStop(0.51, middle)
    gradient.addColorStop(1, base)
    return gradient
  }

  // Foot placement accounts for the extra reach of the leading leg and bent knees.
  function leg(side: 1 | -1, shadow: boolean) {
    const dx = side * swing * 11.7 + 2 * effort
    const lift = walking ? Math.max(0, side * Math.cos(stride)) * 5.5 : 0
    const dy = hip - lift - (side === -1 ? 1.7 : 0)
    if (shadow) {
      const sx = 5.6 * side + dx + 2
      const sy = dy + lift
      oval(sx + 1, sy, 8.3 + lift * 0.4, 2.1, 'rgba(41,37,37,.22)')
      if (lift < 2) oval(sx, sy, 6.6, 1.35, 'rgba(45,32,31,.45)')
      return
    }
    ctx.save()
    ctx.translate(5.6 * side, 0)
    ctx.save()
    ctx.rotate(-Math.atan2(dx, dy))
    ctx.scale(1, Math.hypot(dx, dy) / 17)
    path('M-5 -4 Q-8 5 -4 10 L-4 14 H4 L4 10 Q7 6 6 -4Z', dark)
    path('M-4 -2 L-3 5 L0 7 L-4 8Z', mid, '')
    path('M-4 9 H4 V13 H-4Z', cream, '', 0)
    ctx.restore()
    ctx.translate(dx, dy)
    ctx.rotate(-0.12 * lift)
    path('M-4 -5 Q-1 -7 4 -5 Q11 -5 9 -1 Q5 1 -4 0Z', '#46312b', '#2e2325', 1.8)
    path('M1 -4 L6 -3 M-3 0 L7 0', '', '#bd8963', 1.15)
    ctx.restore()
  }

  function ribbon() {
    // Two hinged ends follow the wind with a slight delay at the tips.
    ctx.save()
    ctx.rotate((walking ? 0.18 : -0.18) + 0.22 * wind)
    path('M0 -2 Q-6 -5 -14 0 L-14 4 Q-8 0 0 3Z', '#b34637', '#723d34', 1.2)
    path('M-1 -1 Q-9 -3 -13 1', '', '#ffac69', 1.4)
    ctx.translate(-13, 2)
    ctx.rotate(-0.18 + 0.34 * flutter)
    path('M0 -2 C-5 2 -7 2 -13 0 L-10 4 L-12 6 Q-5 7 0 2Z', '#cf5841', '#803832', 1)
    path('M-1 -1 Q-5 2 -10 2', '', '#ffa45b', 1.2)
    ctx.restore()
  }

  function robe() {
    // A loose hem turns independently from the fitted upper robe.
    ctx.save()
    ctx.translate(0, -12)
    ctx.rotate(0.045 * swing + 0.07 * wind)
    ctx.scale(1.04 + 0.07 * flutter, 1)
    path('M-13 -1 H13 Q14 9 19 14 Q12 18 6 17 Q-2 21 -21 15 Q-15 9 -13 -1Z', mid)
    path('M-13 1 L-6 2 L-12 13 L-18 14Z M-5 17 L-1 3 L2 16Z M11 15 L10 3 L17 14Z', dark, '')
    path('M-17 13 Q-9 17 0 16 M3 15 Q11 16 16 13', '', light, 1.4)
    ctx.restore()
    path('M-6 -31 L6 -31 Q16 -28 13 -16 L13 -11 Q0 -8 -14 -11 Q-18 -27 -6 -31Z', mid)
    path('M-10 -27 Q0 -19 12 -24 L12 -26 Q2 -33 -10 -27Z M-12 -21 L-4 -12 L-11 -13Z', dark, '')
    if (!back) {
      path('M-8 -28 L4 -18 L10 -27 L6 -29 L3 -23 L-3 -30Z', cream, dark, 1.2)
      path('M4 -19 L-3 -10', '', cream, 2)
      if (baker) {
        path(
          'M-8 -23 L-3 -22 L-1 -17 L9 -17 L10 -22 L12 -22 Q11 -12 18 0 Q9 6 -9 2 Q-4 -13 -8 -23Z',
          shade(-14, 3, '#eec388', '#fff4ce'),
          '#864522',
          1.5,
        )
        path('M-6 -1 Q4 2 15 -2', '', '#db8254', 1.3)
      }
    }
    path('M-14 -15 Q0 -12 13 -16 L14 -11 Q3 -7 -15 -10Z', trim, ink, 1.4)
    if (!back) oval(4, -12, 2.8, 2.8, gold, '#97431c', 1)
    else path('M-4 -13 Q-15 -19 -11 -8 L-4 -11 Q3 -7 6 -12 Q4 -16 -4 -13Z', trim, ink, 1.3)
  }

  function arm(near: boolean) {
    ctx.save()
    ctx.translate(near ? -11 : 11, -23 + (near ? 1 : 0))
    let angle = (near ? -0.63 : 0.63) * swing + 0.07 * breath
    if (miller && near) angle = 0.9 + 0.12 * swing + effort * 0.55
    if (baker) angle = (near ? 0.88 : 1.15) + 0.06 * swing + 0.2 * effort
    if (farmer && !near) angle = 0.97 + 0.09 * swing
    if (farmer && near && working) angle = 1.15 - 0.58 * effort
    ctx.rotate(-angle)
    path('M-4 18 C-6 22 -2 25 2 23 Q6 22 4 17Z', '#ffca91', ink, 1.7)
    path(
      'M-5 -2 Q0 -8 5 -2 Q10 9 6 18 Q1 21 -7 18 Q-9 3 -5 -2Z',
      near ? shade(-4, 18, light, dark, mid) : dark,
    )
    path('M-6 14 Q-1 16 6 14 L6 17 Q2 19 -6 17Z', cream, '', 0)
    if (near) {
      path('M-6 1 Q-4 -5 2 -2 L-3 3 L-5 10Z', light, '')
      path('M6 5 L6 13 L-4 14 L3 11 L0 8Z', dark, '')
      path('M-4 -1 L-6 2', '', '#fff3c0', 1.6)
    }
    ctx.restore()
  }

  function sack() {
    ctx.save()
    ctx.translate(-19 + effort * 3, -13 - 3 * effort)
    ctx.rotate(-0.22 + 0.22 * effort)
    path(
      'M-3 -14 L-9 -21 Q-1 -25 7 -21 L3 -14 Q16 -6 13 10 Q11 17 -10 14 Q-20 12 -13 -2 Q-11 -8 -3 -14Z',
      shade(-22, 15, '#ffdf98', '#a96835', '#e5ab61'),
    )
    path('M-5 -14 L5 -14', '', '#ad3b21', 3.4)
    path('M-10 8 Q-14 -1 -4 -10 M-9 10 L-5 7', '', '#ffe9aa', 2)
    path('M5 12 Q-1 8 2 5 M8 10 L6 4', '', '#94502d', 1.7)
    ctx.restore()
  }

  function basket() {
    ctx.save()
    ctx.translate((back ? 21 : 18) + 3 * effort, -5 + swing * 1.4 + effort * (farmer ? 5 : -3))
    ctx.rotate(farmer ? -0.09 + effort * 0.25 : -0.05)
    oval(0, -6, 15.5, 6, '#793f23', ink)
    if (farmer) {
      for (let i = 0; i < 5; i++) {
        ctx.save()
        ctx.translate(i * 3.2 - 4.5, -6)
        ctx.rotate(0.12 + i * 0.18 - effort * 0.13)
        ctx.scale(1, i % 2 ? 1 : 0.8)
        path('M0 2 L0 -24', '', '#917026', 2.4)
        path('M0 -9 Q-7 -14 -3 -21 L0 -24 Q6 -17 3 -13Z', '#f3c468', '#925120', 1.5)
        path('M0 -11 L-2 -15 M0 -16 L2 -19', '', '#fff4a0', 1.4)
        ctx.restore()
      }
    } else {
      for (const i of [-1, 1, 0]) {
        ctx.save()
        ctx.translate(i * 8, -8 + (i === 0 ? -3 : 0))
        oval(0, 0, 6.7, 5.8, shade(-6, 5, '#fff2a6', '#cf642c', '#ffaa3d'), '#8a4022')
        path('M-4 -1 L-2 -4 M0 -1 L2 -4', '', '#fff6c4', 1.8)
        ctx.restore()
      }
    }
    path('M-15 -6 Q-2 -1 15 -6 L11 5 Q1 10 -10 6Z', shade(-5, 8, '#e69c44', '#90451f'))
    path('M-15 -6 Q0 -1 15 -6 M-11 0 Q0 4 11 0', '', '#ffcc72', 2)
    path('M-7 -2 L-6 5 M0 -2 L0 6 M8 -3 L7 5', '', '#82401e', 1.4)
    ctx.restore()
  }

  function hairKnot(cx: number, cy: number, radius: number) {
    oval(cx, cy, radius, radius, shade(cy - radius, cy + radius, '#885b43', '#302832'), ink, 2)
    oval(cx - 2, cy - 4, 4.8, 1.8, '#d59862', '', 0, -0.45)
    oval(cx - 5, cy - 2.8, 1.6, 1.1, '#f6c083')
    oval(cx + 1, cy + 6, radius, 2.5, '#d55238', ink, 1)
  }

  function strawHat() {
    path(
      'M-31 -26 Q-16 -43 -6 -49 Q-3 -52 1 -50 Q17 -43 31 -30 Q17 -24 -7 -20 Q-28 -18 -31 -26Z',
      shade(-51, -21, '#fff4b6', '#c17c39', '#ebc562'),
      '#593519',
      2.3,
    )
    path('M-23 -28 L-8 -44 M-12 -27 L-5 -43 M1 -28 L-1 -43 M13 -30 L3 -43 M23 -31 L8 -42', '', '#cc7929', 1.3)
    path('M-18 -39 Q-7 -34 16 -40 L20 -38 Q-4 -29 -22 -35 Z', '#c94726', '#92391e', 1.3)
    path('M-29 -26 Q-20 -19 28 -31 M-17 -40 L-5 -48', '', '#fff4b4', 2.4)
    oval(-20, -32, 4, 3.8, '#fff1a2', '#a74d29', 1.2)
    oval(-20, -32, 1.8, 1.8, '#d85825')
  }

  function head() {
    ctx.save()
    ctx.translate(0.8, -30 - 0.62 * breath)
    ctx.rotate(-0.58 * lean + 0.028 * swing + effort * 0.2 + 0.04 * breath)
    ctx.scale(0.84, 0.77)
    const hair = shade(-39, 0, baker ? '#845f46' : '#704f43', '#292433', '#453035')
    if (miller) {
      hairKnot(-6, -44, 9.3)
      path('M-16 -36 L8 -41', '', gold, 2.5)
    }
    if (baker) {
      hairKnot(-14, -41, 9.5)
      hairKnot(11, -41, 9)
    }
    if (farmer) {
      ctx.save()
      ctx.translate(-19, -31)
      ribbon()
      ctx.restore()
      ctx.save()
      ctx.translate(-19, -15)
      ctx.rotate(0.14 * wind - 0.16 * swing)
      for (let i = 0; i < 3; i++)
        oval(-Math.sin(0.6 * i + swing) * i, 4 + i * 6, 5 - i * 0.55, 6, hair, ink, 1.7)
      oval(-1, 19, 4.5, 2, '#d55d36', ink, 1.2)
      ctx.restore()
      oval(18, -9, 4, 11, hair, ink)
      oval(0, -25, 31.5, 8.3, '#a65b25', ink, 2, -0.07)
    }
    path(
      'M-21 -12 C-28 -35 -10 -44 4 -41 C19 -40 25 -28 22 -13 Q21 -2 6 -1 Q-17 2 -21 -12Z',
      hair,
      '#3b2224',
      2.2,
    )
    if (!back) {
      const skin = shade(-30, 0, '#de9369', '#ffcc9b', '#ffdfad')
      path('M-13 -19 Q-12 -34 8 -34 Q22 -34 22 -14 C23 2 -6 8 -13 -10Z', skin, ink)
      path('M-11 -22 Q6 -17 20 -24 L21 -18 Q3 -15 -6 -19 L-8 -10 L-1 -2 Q-8 -3 -11 -11Z', '#dc8861', '')
      oval(-12, -11, 4.7, 5.1, '#ffb279', ink, 1.4)
      path('M-13 -10 Q-14 -14 -11 -12', '', '#b5624e', 1.2)
      path(
        'M-17 -20 C-16 -41 16 -49 22 -23 Q16 -23 11 -30 Q10 -24 6 -22 L5 -26 Q0 -20 -6 -19 L-7 -23 L-10 -12Z',
        hair,
        '#3c2024',
        1.5,
      )
      path('M-2 -19 Q0 -21 3 -20 M13 -20 Q16 -22 18 -20', '', '#62332a', 1.6)
      oval(-4.6, -9, 3.9, 2, '#eb8b72')
      oval(18.2, -9.2, 2.7, 1.8, '#ed8c71')
      path('M-7 -10 L-5 -11 M-4 -11 L-3 -11 M9 -12 L10 -11', '', '#fff5ce', 1.15)
      path('M8 -10 L10 -9', '', '#d0794d', 1.05)
      const blinking = (time + phase + 1) % 3.84 < 0.13
      if (blinking) {
        path('M-2 -12 Q0 -10 3 -12 M13 -12 Q15 -10 17 -12', '', '#381f24', 2)
      } else {
        for (const cx of [0.6, 15.1]) {
          oval(cx, -13.4, 2.24, 3.47, '#33232a')
          oval(cx - 0.55, -15.2, 0.92, 1, '#fff9d9')
        }
      }
      path('M6 -6 Q8 -4 11 -6', '', '#a43c27', 1.55)
      if (!miller) oval(-13, -6, 1.8, 2.3, gold, '#8f4e24', 1)
    } else {
      oval(19, -11, 3.7, 4.8, '#ffbb86', ink)
      path('M-13 -9 C-6 -4 10 -8 13 -16 M-6 -4 L-1 -2', '', '#6c4135', 1.8)
    }
    path('M-19 -26 Q-15 -37 -3 -37 L-9 -32 L-5 -33 Q-11 -31 -12 -29 L-10 -32Z', '#aa7556', '')
    path('M-18 -30 Q-12 -38 -5 -38 M-3 -38 L1 -38', '', '#dfac77', 1.75)
    path('M-16 -21 Q-21 -19 -23 -12 Q-24 -19 -19 -24', hair, '')
    if (baker) {
      path('M-22 -29 Q-13 -41 15 -35', '', '#ce6243', 3.4)
      for (const [px, py] of [
        [-20, -30],
        [-15, -31],
        [-17, -26],
      ] as const)
        oval(px, py, 3.4, 3.4, cream, '#a64d2e', 1)
      oval(-17, -29, 1.8, 1.8, '#f89520')
    }
    if (farmer) strawHat()
    ctx.restore()
  }

  ctx.save()
  ctx.translate(x, y)
  ctx.scale((height / 100) * facing, height / 100)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  oval(6 * facing, -0.2, 23, 5.7, 'rgba(49,55,55,.16)', '', 0, facing * 0.07)
  oval(0, -1, 16, 4, 'rgba(41,38,33,.21)')
  ctx.translate(0, -hip)
  leg(-1, true)
  leg(1, true)
  leg(-1, false)
  leg(1, false)
  ctx.rotate(lean)
  ctx.scale(0.95, 1.12)
  if (baker || miller) {
    ctx.save()
    ctx.translate(-12, baker ? -12 : -27)
    ctx.scale(baker ? 0.91 : 1.14, 0.83)
    ribbon()
    ctx.restore()
  }
  arm(false)
  if (miller && !back) sack()
  if (!miller && back) basket()
  robe()
  if (miller && !back) {
    path('M-15 -24 Q-5 -23 6 -10', '', ink, 4.6)
    path('M-15 -24 Q-5 -23 6 -10', '', '#f0be65', 2.4)
  }
  if (farmer) arm(true)
  if (!miller && !back) basket()
  if (!farmer) arm(true)
  if (miller && back) sack()
  head()

  // A small airborne arc of grain or flour accompanies each lift.
  if (working && cycle > 0.48) {
    const flight = (cycle - 0.48) / 0.52
    ctx.globalAlpha *= Math.sin(flight * Math.PI)
    for (let i = 0; i < 5; i++) {
      const px = (miller ? -1 : 1) * (22 + i * 2.7 + flight * 9)
      const py = (miller ? -31 : -12) - Math.sin(flight * Math.PI) * (12 + ((i * 7) % 11)) + i
      oval(px, py, 1.2, farmer ? 2.2 : 1.4, farmer ? '#ffd14d' : '#fff9eb', '', 0, i + flight * 5)
    }
  }
  ctx.restore()
}
