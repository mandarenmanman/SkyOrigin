import { art } from './illustrations'
import { glyph } from './glyphs'
import { resources, type Island } from './state'
export const esc = (s: string) =>
  s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
export const item = art
export const icon = (name: string) => art(name) || glyph(name)
export const key = (id: string, name: string, ico = id, cl = 'stud') =>
  `<button class="${cl}" data-do="${id}" aria-label="${name}">${icon(ico)}</button>`
export const button = (id: string, label: string, style = 'btn', enabled = true) =>
  `<button class="${style}" data-do="${id}" ${enabled ? '' : 'disabled'}>${label}</button>`
export const row = (id: string, title: string, desc = '', lead = '', tail = glyph('chevron')) =>
  button(
    id,
    `${lead}<span class="grow"><b>${title}</b>${desc ? '<small>' + desc + '</small>' : ''}</span>${tail}`,
    'row',
  )
export const group = (...parts: string[]) => '<div class="group">' + parts.join('') + '</div>'
export const hint = (s: string) => '<p class="hint">' + s + '</p>'
export const chip = (kind: string, n: number) => `<span class="chip">${art(kind)}<b>${n}</b></span>`
const tile = (k: string, name: string, id = k) => button(id, art(k) + '<span>' + name + '</span>', 'tile')
export function hud(s: Island) {
  return `<div class="corner">
    <button class="identity" data-do="profile" title="我的天空之城">
      ${art('island')}
      <strong id="name">${esc(s.name)}</strong>
      <small id="date"></small>
    </button>
    <button class="mission" data-do="goal"><span class="flag">${glyph('flag')}</span><span id="task"></span>${glyph('chevron')}</button>
  </div>
  <div class="inventory" aria-label="岛上物资">${Object.entries(resources)
    .map(
      ([k, n]) =>
        `<button data-do="bag" data-resource="${n}" aria-label="${n}">${art(k)}<b id="n-${k}"></b></button>`,
    )
    .join('')}</div>
  <div class="tools">${key('camera', '拍明信片', 'camera', 'tool')}${key('music', '环境音与音乐', 'music', 'tool')}${key('settings', '设置', 'settings', 'tool')}</div>
  <nav class="dock" aria-label="岛屿菜单">
    ${tile('build', '营造')}${tile('bag', '仓库')}${tile('people', '居民')}${tile('book', '藏书楼', 'library')}${tile('scroll', '手记', 'journal')}
  </nav>
  <div class="time">${key('pause', '暂停')}<time id="clock"></time><button class="speed" aria-label="切换时间流速" data-do="speed">1×</button></div>
  <div class="zoom">${key('plus', '放大')}${key('home', '镜头归位', 'compass', 'compass')}${key('minus', '缩小')}</div>`
}
