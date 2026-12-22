import type { Pane } from './panels'
import { key, icon } from './ui'
import { people, type Role } from './state'

// Image coordinates follow the eight illustrated chapter headings in hud-vignettes.
const scenes: Record<string, number> = {
  field: 0,
  mill: 1,
  oven: 2,
  bakery: 2,
  shop: 2,
  preview: 4,
  build: 3,
  decor: 3,
  tree: 3,
  plan: 6,
  canal: 1,
  relocate: 4,
  reflect: 4,
  library: 4,
  guest: 4,
  note: 4,
  write: 4,
  read: 4,
  journal: 4,
  duty: 4,
  recipe: 5,
  story: 5,
  dock: 6,
  port: 6,
  trade: 6,
  net: 6,
  relay: 6,
  world: 6,
  jade: 5,
  talk: 6,
  album: 6,
  gallery: 6,
  help: 6,
}
const badges: Record<string, string> = {
  field: 'wheat',
  mill: 'flour',
  oven: 'bread',
  bakery: 'bread',
  shop: 'bread',
  preview: 'book',
  build: 'build',
  decor: 'build',
  tree: 'leaf',
  plan: 'wheat',
  canal: 'build',
  relocate: 'book',
  reflect: 'pen',
  dock: 'compass',
  atlas: 'compass',
  port: 'island',
  trade: 'bag',
  net: 'compass',
  relay: 'compass',
  world: 'island',
  jade: 'jade',
  talk: 'mail',
  journal: 'scroll',
  duty: 'mail',
  story: 'jade',
  recipe: 'book',
  objectives: 'flag',
  bag: 'bag',
  people: 'people',
  resident: 'people',
  library: 'book',
  guest: 'book',
  note: 'pen',
  write: 'pen',
  read: 'book',
  profile: 'island',
  settings: 'settings',
  help: 'compass',
  album: 'camera',
  gallery: 'camera',
  photo: 'album',
  look: 'album',
  confirm: 'danger',
}
export function renderWindow(dialog: HTMLDialogElement, p: Pane, screen: string) {
  const [view, arg] = screen.split(':')
  const landscape = view === 'resident' ? people[arg as Role].place : view
  const index = scenes[landscape] ?? 7
  const short =
    view === 'atlas' ||
    view === 'dock' ||
    view === 'trade' ||
    view === 'port' ||
    (view === 'duty' && !['history', 'leave'].includes(arg)) ||
    ['photo', 'look', 'confirm', 'plan'].includes(view) ||
    (view === 'net' && ['pictures', 'article', 'pair', 'books'].includes(arg)) ||
    (view === 'talk' && ['dm', 'room'].includes(arg))
  const banner = short
    ? ''
    : `<div class="vignette" style="background-position:${index % 2 ? '99.7%' : '0.3%'} ${[0.4, 33.5, 66.5, 99.6][Math.floor(index / 2)]}%"></div>`
  dialog.dataset.view = view
  dialog.className = [p.wide ? 'wide' : '', short ? 'brief' : ''].join(' ')
  dialog.setAttribute('aria-labelledby', 'chapter-name')
  dialog.innerHTML = `<header>
    ${banner}
    ${p.back ? key(p.back, '返回', 'back', 'stud return') : ''}
    <h2 id="chapter-name">${icon(badges[view] || 'leaf')}<span>${p.title}</span></h2>
    ${key('close', '关闭', 'close', 'stud exit')}
  </header>
  <div class="pane">${p.body}</div>`
  if (!dialog.open) dialog.showModal()
}
