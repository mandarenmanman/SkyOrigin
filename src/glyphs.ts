const ink = '#613924'
const ivory = '#fffae1'
const honey = '#ffc041'
const coral = '#ef6942'

const shape = (d: string, fill: string) => `<path fill="${fill}" d="${d}"/>`
const shade = (d: string, fill: string) => `<path stroke="none" fill="${fill}" d="${d}"/>`
const line = (d: string, stroke = ink, width = 2) =>
  `<path fill="none" stroke="${stroke}" stroke-width="${width}" d="${d}"/>`
const disc = (x: number, y: number, r: number, fill: string, stroke = 'none') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}"/>`

// Rounded ivory inlay with a dark edge and a narrow amber bevel.
const inlay = (d: string, width = 4.3) =>
  line(d, '#503123', width + 3.6) + line(d, '#eab464', width + 0.6) + line(d, ivory, width - 0.8)

const marks: Record<string, string> = {
  sun:
    shape(
      'M16 1 20 7 26.5 5.5 25 12 31 16 25 20 26.5 26.5 20 25 16 31 12 25 5.5 26.5 7 20 1 16 7 12 5.5 5.5 12 7Z',
      '#f49a2d',
    ) +
    disc(16, 16, 8.5, '#ffe56e', '#b75b21') +
    shade('M10 20Q20 22 22 12Q26 21 16 23Q12 23 10 20Z', honey) +
    line('M11 15Q11 12 15 11', ivory, 2.8),
  moon:
    shape('M16 3A13 13 0 1 0 29 20C17 24 10 12 16 3Z', '#ffde74') +
    shade('M5 15Q10 28 25 23Q18 31 10 25Q5 21 5 15Z', '#e99c39') +
    shape('M24 3Q25 9 30 10Q25 11 24 16Q23 11 18 10Q23 9 24 3Z', '#fff396') +
    line('M7 14 9 10', ivory, 2.5),
  flag:
    shape('M5 6H9V29H5Z', '#da8b42') +
    shape('M9 6C17 1 21 10 29 6L25 13 29 20C21 24 17 14 9 19Z', '#e85038') +
    shade('M10 7Q16 4 21 9Q16 7 10 10Z', '#ffaf66') +
    shade('M18 9 19.5 12 22 13 19.5 14 18 17 16 14 13 13 16 12Z', '#ffe383') +
    disc(7, 5, 3.3, honey, ink),
  edit:
    shape('M4 21 20 5Q23 1 27 5Q31 9 27 12L11 28 2 30Z', honey) +
    shade('M7 22 21 8 23 10 9 24Z', '#fff39c') +
    shape('M19 6 26 13 29 10Q30 7 26 4Q23 1 19 6Z', coral) +
    shape('M4 21 11 28 2 30Z', '#ffe3af') +
    shade('M3 25 7 29 2 30Z', ink) +
    line('M16 9 23 16', ink, 1.7),
  pin:
    shape('M16 30Q4 18 4 13A12 11 0 1 1 28 13Q28 19 16 30Z', coral) +
    shade('M26 11Q27 17 16 28L13 24Q24 19 26 11Z', '#bc4032') +
    disc(16, 13, 5.2, ivory, ink) +
    line('M8 11Q9 7 13 6', '#ffcb90'),
  album:
    shape('M2 8 25 3 29 22 6 27Z', '#eab564') +
    shape('M5 7H30V28H5Z', ivory) +
    shade('M8 10H27V23H8Z', '#8cd7dc') +
    disc(21.5, 14, 2.5, '#ffdc63') +
    shade('M8 23V20L14 13 22 23Z', '#418270') +
    shade('M16 23 23 17 27 20V23Z', '#8fb444') +
    shade('M14 13 11 17 14 16 17 17Z', ivory),
  danger:
    shape('M13 5Q16 0 19 5L30 25Q31 29 27 29H5Q1 29 2 25Z', '#ffbd3d') +
    shade('M5 26 16 5 8 25Z', '#fff8a2') +
    line('M16 12V19', '#892e1f', 3.6) +
    disc(16, 24, 2, '#892e1f'),
  eye:
    shape('M1 16Q16-4 31 16Q16 36 1 16Z', ivory) +
    disc(16, 16, 7.4, '#54b09b', ink) +
    disc(16, 16, 3.9, '#36443b') +
    disc(13, 13, 2.3, '#fff'),
  lock:
    line('M8 15V10A8 8 0 0 1 24 10V15', ink, 6) +
    line('M8 15V10A8 8 0 0 1 24 10V15', '#edcf9f', 2.3) +
    shape('M5 12H27V26Q27 29 24 29H8Q5 29 5 26Z', honey) +
    shade('M6 23Q20 30 26 14V26Q26 28 23 28H8Q6 28 6 26Z', '#e78c31') +
    disc(16, 19, 3, ink) +
    line('M16 19V24', ink, 3.1) +
    line('M8 18V15H12', '#fff399'),
  mail:
    shape('M2 6H30V26H2Z', '#fce29f') +
    shade('M3 7 16 17 29 7Z', ivory) +
    line('M3 7 16 18 29 7M3 25 13 16M29 25 19 16', '#9b5a30', 1.9) +
    disc(16, 18, 4.5, '#d64936', '#843f27') +
    line('M14 17 16 16', '#ffb75d', 1.6),
  leaf:
    shape('M7 25Q0 9 18 7Q25 6 28 2Q31 30 7 25Z', '#99c953') +
    shade('M8 24Q23 19 27 6Q28 25 8 24Z', '#4d9957') +
    line('M3 29 20 14M12 21 13 14M13 20 20 20', '#42673b', 2.4) +
    line('M9 15Q12 11 18 10', '#eafa93'),
  help:
    disc(16, 16, 13.4, '#64b4af', ink) +
    shade('M5 20Q21 29 28 11Q32 23 19 28Q10 30 5 20Z', '#268180') +
    line('M11 12C11 5 21 6 21 12Q21 15 18 16Q16 17 16 19', ivory, 3.7) +
    disc(16, 24, 2.1, ivory),
  heart:
    shape('M16 29C9 24 2 19 2 11C2 3 12 1 16 9C20 1 30 3 30 11C30 19 23 24 16 29Z', '#ff7358') +
    shade('M5 15Q17 27 29 10Q30 16 16 27Q10 23 5 15Z', '#d1393b') +
    line('M6 12Q6 8 10 8', '#ffdb9d', 2.6),
  clock:
    disc(16, 16, 13.7, '#eca74a', ink) +
    disc(16, 16, 10.2, ivory, '#b7753e') +
    line('M16 9V16L22 19', ink, 2.8) +
    disc(16, 16, 2.3, '#cc5631'),
  check: shape('M2 16 7 11 13 17 25 4 30 9 13 27Z', '#70bd64') + line('M6 15 13 22 26 8', '#cef18c', 1.9),
  trash:
    shape('M6 10H26L24 27Q24 29 21 29H11Q8 29 8 27Z', '#e9774c') +
    shape('M12 7V3H20V7ZM4 7H28V11H4Z', '#ffb869') +
    line('M12 15 13 24M20 15 19 24', '#8e4228', 2.6),
  spark:
    shape('M14 3Q16 15 26 17Q16 19 14 30Q12 19 2 17Q12 15 14 3Z', '#ffcd43') +
    shade('M14 12 17 17 14 22 11 17Z', ivory) +
    shape('M26 2 27.5 6 31 7.5 27.5 9 26 13 24 9 21 7.5 24 6Z', '#ffe27d'),
  pen:
    shape('M11 19 25 3Q28 1 30 5L16 23Z', '#e89b3d') +
    line('M18 15 26 5', '#ffea88', 1.8) +
    shape('M15 14 20 18 16 23 11 19Z', '#42a28c') +
    shape('M12 18Q7 17 6 23Q5 28 2 29Q16 30 16 22Z', '#ffe5ac') +
    shade('M6 23Q11 27 14 24Q11 29 3 29Z', '#423238'),

  plus: inlay('M16 6V26M6 16H26'),
  minus: inlay('M6 16H26'),
  pause: inlay('M10 7V25M22 7V25', 5.3),
  play:
    shape('M7 6Q7 2 11 4L28 14Q31 16 28 18L11 28Q7 30 7 26Z', ivory) +
    shade('M9 25 27 15 28 17 10 27Q9 28 9 25Z', '#eab464'),
  close: inlay('M7 7 25 25M7 25 25 7'),
  back: inlay('M26 16H6M15 7 6 16 15 25'),
  arrow: inlay('M6 16H26M17 7 26 16 17 25'),
  fit: inlay('M5 11V5H11M21 5H27V11M27 21V27H21M11 27H5V21', 3.5),
  chevron: inlay('M11 6 21 16 11 26'),
  down: inlay('M6 11 16 21 26 11'),
  up: inlay('M6 21 16 11 26 21'),
  tick: inlay('M5 16 13 24 27 8'),
}

export function glyph(name: string): string {
  if (!Object.hasOwn(marks, name)) return ''
  return `<svg class="glyph" viewBox="0 0 32 32" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
    <g stroke="${ink}" stroke-width="2.1" stroke-linejoin="round" stroke-linecap="round">${marks[name]}</g>
  </svg>`
}
