import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'

// Run "node tests/ui.mjs" after building. Each layout starts in its own offline profile.
const url = pathToFileURL(resolve('dist/index.html')).href
const errors = []
const action = (id) => `[data-do${id.endsWith(':') ? '^' : ''}="${id}"]`

// A single-file build can silently lose a large CSS URL. Inspect the computed
// styles in Chrome and keep the multi-megabyte data URIs inside the page.
async function checkAtlases() {
  const problems = []
  const decoded = new Set()
  for (const selector of ['.art', '.vignette', '.portrait', '.identity::before', '.btn::before']) {
    const [base, pseudo] = selector.split('::')
    const node = document.querySelector(base)
    if (!node) {
      problems.push(selector + ' missing')
      continue
    }
    const style = getComputedStyle(node, pseudo ? '::' + pseudo : null)
    const image = style.backgroundImage
    if (pseudo && ['none', 'normal'].includes(style.content)) problems.push(selector + ' not rendered')
    if (!image.startsWith('url("data:image/') || !image.endsWith('")')) {
      problems.push(selector + ' has no embedded image')
      continue
    }
    if (decoded.has(image)) continue
    const img = new Image()
    img.src = image.slice(5, -2)
    try {
      await img.decode()
      if (img.naturalWidth < 2 || img.naturalHeight < 2) problems.push(selector + ' invalid atlas size')
      decoded.add(image)
    } catch {
      problems.push(selector + ' failed to decode')
    }
  }
  return problems
}

// Runs in the page. Vertical scrolling within long panels is intentional.
function checkLayout(root) {
  const problems = []
  const pane = root.querySelector('.pane')
  const bounds = root.getBoundingClientRect()
  if (bounds.left < -1 || bounds.top < -1 || bounds.right > innerWidth + 1 || bounds.bottom > innerHeight + 1)
    problems.push('outside viewport')
  if (pane) {
    if (pane.clientWidth < 180 || pane.clientHeight < 90) problems.push('collapsed panel')
    if (pane.scrollWidth > pane.clientWidth + 2) problems.push('horizontal panel overflow')
    if (
      pane.scrollHeight > pane.clientHeight + 2 &&
      !['auto', 'scroll'].includes(getComputedStyle(pane).overflowY)
    )
      problems.push('unreachable panel content')
  }
  const scrollTop = pane?.scrollTop
  for (const el of root.querySelectorAll('[data-do],a[download],input,textarea')) {
    if (!el.getClientRects().length || el.matches(':disabled')) continue
    const name = el.dataset.do || el.id || el.tagName
    if (pane?.contains(el)) el.scrollIntoView({ block: 'nearest', behavior: 'instant' })
    const r = el.getBoundingClientRect()
    if (r.left < -1 || r.right > innerWidth + 1) problems.push(name + ' clipped horizontally')
    if (!el.matches('input,textarea')) {
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (!el.contains(hit)) problems.push(name + ' covered or unreachable')
    }
  }
  if (pane) pane.scrollTop = scrollTop
  return problems
}

async function inspect(browser, mode, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, offline: true })
  page.setDefaultTimeout(6000)
  const dialog = page.locator('#dialog')
  let current = 'island'
  let count = 0
  const fail = (message) => errors.push(`${mode}/${current}: ${message}`)
  page.on('pageerror', (e) => fail(e.message))
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) fail('unexpected network request')
  })
  page.on('websocket', () => fail('unexpected discovery connection before consent'))
  const click = (id) =>
    page
      .locator(action(id) + ':visible')
      .last()
      .click()
  const close = async () => {
    await click('close')
    await dialog.waitFor({ state: 'hidden' })
  }
  async function shot(name, expected, selector = '#dialog') {
    current = name
    const root = page.locator(selector)
    if (selector === '#dialog') await root.locator('.pane').waitFor()
    await root
      .locator(expected.startsWith('#') ? expected : action(expected))
      .first()
      .waitFor()
    await page.mouse.move(2, 2)
    await root.evaluate(async (el) => {
      await document.fonts.ready
      await Promise.all([...el.querySelectorAll('img')].map((img) => img.decode()))
    })
    await page.screenshot({
      path: `.cache/ui-${mode}-${name}.jpg`,
      animations: 'disabled',
      quality: 90,
    })
    for (const issue of await root.evaluate(checkLayout)) fail(issue)
    count++
  }
  async function open(id, expected, name = id, selector) {
    current = name
    await click(id)
    await shot(name, expected, selector)
  }
  async function cancelDeletion(kind) {
    const edit = dialog.locator(action('delete' + kind + ':'))
    const original = await edit.getAttribute('data-do')
    const title = '还没保存的修改'
    await dialog.locator('#title').fill(title)
    await open(original, original.replace('delete', 'drop'), 'confirm-' + kind.toLowerCase())
    await dialog.getByRole('button', { name: '取消', exact: true }).click()
    await dialog.locator(action(original)).waitFor()
    assert.equal(await dialog.locator('#title').inputValue(), title)
  }
  try {
    await page.goto(url)
    await page.locator('#loading').waitFor({ state: 'detached' })
    await shot('island', 'profile', '#hud')
    await open('bag', 'field')
    await open('field', 'job:field')
    // The field dialog and the underlying HUD together exercise all five styles.
    for (const issue of await page.evaluate(checkAtlases)) fail(issue)
    await close()
    for (const [id, expected] of [
      ['mill', 'job:repair'],
      ['oven', 'job:oven'],
      ['dock', 'album'],
    ]) {
      await click('bag')
      await open(id, expected)
      await close()
    }
    await open('people', 'resident:farmer')
    await open('resident:farmer', 'toggle:farmer', 'resident')
    await close()
    await open('journal', 'story')
    await open('objectives', 'write')
    await close()
    await click('journal')
    await open('duty:home', '#duty-duration', 'duty')
    await open('duty:preview', 'duty:leave', 'forecast')
    await open('duty:leave', 'duty:return', 'depart')
    await open('duty:return', 'duty:settle', 'letter')
    await open('duty:cancel', 'duty:history', 'duty-cancel')
    await open('duty:history', 'duty:read:1', 'duty-history')
    await close()
    await click('journal')
    await open('tree', 'canal')
    await open('plan:detour', 'plan:fair', 'market')
    await open('plan:low', 'plan:bridge', 'canal-route')
    await open('plan:bridge', 'sendGrain:bridge', 'high-bridge')
    await click('tree')
    await open('canal', 'water:stop')
    await open('water:stop', 'water:fix', 'dry')
    await open('field', 'canal', 'dry-field')
    await click('canal')
    await click('water:fix')
    await close()
    await open('library', 'write')
    await open('guest', 'library')
    await click('library')
    await open('recipe', 'story')
    await open('reflect:recipe', '#body', 'reflection')
    await close()
    await click('library')
    await open('write', '#title')
    await page.fill('#title', '春天的第一页')
    await page.fill('#body', '今天在桥上，听见了水车转动的声音。')
    await click('saveNote:')
    await open('note:', 'deleteNote:', 'edit')
    await cancelDeletion('Note')
    await close()
    await open('settings', 'help')
    await open('help', 'settings')
    await close()
    await open('profile', '#islandName')
    await open('album', 'gallery', 'album-empty')
    await close()
    await open('build', 'place:peach')
    await open('place:peach', 'cancel', 'placement', '#temp')
    await click('cancel')
    await click('build')
    await click('place:loft')
    await click('at:1')
    await click('build')
    await open('decor:1', 'relocate:1', 'loft')
    await click('library:')
    await click('write:')
    await page.fill('#title', '阁中密记')
    await page.fill('#body', '桃花开时再看。')
    await click('saveNote:')
    await shot('shelves', 'guest:')
    await click('guest:')
    assert.doesNotMatch(await dialog.textContent(), /阁中密记/)
    await close()
    await click('profile')
    await open('preview:tour', 'net:back', 'preview', '#temp')
    await page.locator('#temp [data-do^="preview:books:"]').click()
    await shot('preview-books', 'preview:books:')
    await dialog.getByText('听溪阁', { exact: true }).click()
    assert.doesNotMatch(await dialog.textContent(), /阁中密记|桃花开时/)
    await close()
    await click('net:back')
    await click('build')
    await click('decor:1')
    await open('relocate:1', '#destination', 'move-books')
    await click('dismantle:1')
    await click('library')
    await dialog.getByText('阁中密记').waitFor()
    await close()
    await click('journal')
    await open('story', 'next:0')
    await open('next:0', 'next:1', 'story-kitchen')
    await open('next:1', '#signature', 'story-jade')
    await page.fill('#signature', '云游客')
    await open('next:2', 'next:3', 'story-letter')
    await open('next:3', '#blessing', 'story-reply')
    await page.fill('#blessing', '愿你们岁岁相伴。')
    await open('next:4', 'recipe', 'story-end')
    await close()
    await click('journal')
    await open('bakery:open', 'bakery:act:bake2', 'bakery')
    for (const action of ['bake2', 'B01', 'signB', 'lunch', 'C01']) await click('bakery:act:' + action)
    await shot('bakery-dock', 'bakery:act:signC')
    await click('bakery:act:signC')
    await click('bakery:act:bake3')
    await dialog.locator(action('bakery:act:supper')).waitFor()
    await page.reload()
    await page.locator('#loading').waitFor({ state: 'detached' })
    await click('journal')
    await click('bakery:open')
    await click('bakery:act:supper')
    await click('bakery:act:home')
    await dialog.getByText(/八张麦穗印全部核销/).waitFor()
    await click('bakery:check')
    await dialog.getByText(/核对通过/).waitFor()
    await shot('bakery-report', 'bakery:restart')
    assert.match(await dialog.textContent(), /在架 40/)
    await open('bakery:book', 'bakery:open', 'bakery-log')
    await close()
    await open('camera', 'shoot', 'camera', '#temp')
    await open('shoot', '#cover', 'photo')
    await cancelDeletion('Photo')
    await page.locator('#cover').check()
    await open('savePhoto:', 'photo:', 'album')
    await open('gallery', 'look:')
    await open('look:', 'gallery', 'postcard')
    await close()
    await click('journal')
    await click('dock')
    await open('world:home', 'world:new', 'world')
    await open('world:import', '#council-input', 'world-import')
    await close()
    await click('journal')
    await click('dock')
    await click('find:home')
    await click('find:public')
    await open('find:new', '#find-reconnect', 'invite-settings')
    const reconnect = page.locator('#find-reconnect')
    assert.equal(await reconnect.isChecked(), false)
    await page.locator('#find-turn-mode').selectOption('turn-only')
    const profile = page.locator('#find-turn-profile')
    await profile.waitFor()
    assert.equal(await profile.getAttribute('type'), 'password')
    await reconnect.check()
    await shot('turn-reconnect', 'find:start:new')
    await click('find:public')
    await click('find:new')
    assert.equal(await reconnect.isChecked(), false)
    assert.equal(await profile.inputValue(), '')
    await close()
    await click('journal')
    await click('dock')
    await open('net:chart', 'net:settings', 'chart')
    await open('net:metrics', '#diagnostics', 'diagnostics')
    await click('net:chart')
    await open('relay:home', 'relay:help', 'relay')
    await open('relay:help', 'relay:on', 'relay-help')
    await click('relay:home')
    await open('relay:import', '#incoming', 'relay-import')
    await click('relay:home')
    await open('relay:add', '#relay-url', 'relay-node')
    await click('relay:home')
    await click('net:chart')
    await open('shop:home', 'shop:about', 'shop')
    await open('shop:about', 'shop:create', 'shop-about')
    await open('shop:create', '#store-count', 'shop-stock')
    await open('shop:home', 'shop:open', 'shop-counter')
    await open('shop:open', 'shop:issue', 'shop-open')
    await open('shop:book', 'shop:home', 'shop-ledger')
    await click('shop:home')
    await click('net:chart')
    await open('net:members', 'net:register', 'members')
    await open('net:register', '#incoming', 'register')
    await click('net:members')
    await click('net:chart')
    await open('net:settings', 'net:photos', 'privacy')
    await click('net:chart')
    await open('net:copies', 'net:chart', 'copies')
    await click('net:chart')
    await open('talk:home', 'talk:new', 'chats')
    await open('talk:new', '#roomName', 'new-chat')
    await close()
    console.log(`${mode} ${width}×${height}: ${count} screenshots in .cache/ui-${mode}-*.jpg`)
  } catch (e) {
    fail(e.message)
    await page.screenshot({ path: `.cache/ui-${mode}-error.jpg` }).catch(() => {})
  } finally {
    await page.close()
  }
}

await mkdir('.cache', { recursive: true })
const browser = await chromium.launch({ channel: process.env.SKY_BROWSER || 'chrome', headless: true })
try {
  await inspect(browser, 'desktop', 1280, 720)
  await inspect(browser, 'portrait', 390, 844)
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
