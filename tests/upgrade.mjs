import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile, readFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const old = resolve(process.argv[2] ?? 'dist/SkyOrigin-v0.5.0.zip')
const versions = new Map([
  ['ef332f7607061fe7ff99960b5f42b5c57360df0cf60ffb6dff2cec591eee797f', '0.5.1'],
  ['73c6da58bb4e32af4a17fec574362a68c63d98b7bfe8602783c190c9919b6aa6', '0.5.0'],
  ['f87b6490ae8cb9beb26437d5f2954253fe38ad52f122908d81b02a9ae9613477', '0.4.1'],
  ['5e509cce19e84aeaf3390e6f3b8a46f972c8056fdcd46d28d4c89452cc1e5b9f', '0.4.0'],
  ['205524d9fd62b077b88841f61e3ec51853671d400c27f8ed404f8efa2c003723', '0.2.0'],
  ['149c613a654646059ff05bc051a23950f2c964d5b0b568cd0b943ff9c770695e', '0.3.0'],
])
const previous = versions.get(
  createHash('sha256')
    .update(await readFile(old))
    .digest('hex'),
)
assert.ok(previous, 'Unrecognized source archive')
const current = JSON.parse(await readFile('package.json', 'utf8')).version
await mkdir('.cache', { recursive: true })
const home = await mkdtemp(resolve('.cache', 'upgrade-'))
const index = join(home, 'index.html')
const windows = process.platform === 'win32'
const initial = execFileSync(windows ? 'tar.exe' : 'unzip', [windows ? '-xOf' : '-p', old, 'index.html'], {
  maxBuffer: 32 * 1024 * 1024,
  windowsHide: true,
})
await writeFile(index, initial)
const b = await chromium.launch({ channel: process.env.SKY_BROWSER ?? 'chrome', headless: true })
const errors = []
try {
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } })
  p.setDefaultTimeout(9000)
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('websocket', () => errors.push('unexpected socket'))
  const click = (id) =>
    p
      .locator('[data-do="' + id + '"]:visible')
      .last()
      .click()
  const go = async () => {
    await p.goto(pathToFileURL(index).href)
    await p.locator('#loading').waitFor({ state: 'detached' })
  }
  const key = async () => {
    for (const id of ['journal', 'dock', 'net:chart', 'net:members']) await click(id)
    const pub = await p.locator('.fingerprint').innerText()
    await click('close')
    return pub
  }
  const data = () => p.evaluate(() => JSON.parse(localStorage.getItem('skyorigin.home.v1')))
  await go()
  await click('settings')
  await p.getByText(previous === '0.2.0' ? 'v0.2' : 'v' + previous).waitFor()
  await click('close')
  await click('field')
  await click('job:field')
  await click('goal')
  await click('job:repair')
  await click('library')
  await click('write')
  await p.fill('#title', '上一版的手稿')
  await p.fill('#body', '岛上藏书不随版本更新公开。')
  await click('saveNote:')
  await click('close')
  await click('camera')
  await click('shoot')
  await p.fill('#title', '旧版画廊')
  await p.locator('button[data-do^="savePhoto:"]').click()
  await p.locator('button[data-do^="photo:"]').first().waitFor()
  await click('close')
  const original = await key()
  await p.goto('about:blank')
  await copyFile('dist/index.html', index)
  await go()
  await click('settings')
  await p.getByText('v' + current).waitFor()
  await click('close')
  assert.equal(await key(), original)
  const now = await data()
  assert.equal(now.repaired, true)
  assert.equal(now.stock.wheat, 12)
  assert.equal(now.notes[0].title, '上一版的手稿')
  assert.equal(now.notes[0].published, false)
  await click('profile')
  await click('album')
  await p
    .getByText(/旧版画廊/)
    .first()
    .waitFor()
  await click('close')
  await click('journal')
  await click('duty:home')
  await click('duty:preview')
  await click('duty:leave')
  await click('duty:return')
  await click('duty:settle')
  await p.getByText('值守已入账', { exact: true }).waitFor()
  const result = await data()
  assert.equal(result.id, now.id)
  assert.deepEqual(result.notes, now.notes)
  assert.equal(result.duty.seq, 1)
  assert.deepEqual(errors, [])
  console.log(
    'v' +
      previous +
      ' → v' +
      current +
      ' same-path upgrade keeps the account key, island id, repairs, materials, private page and album. New signed shift settled.',
  )
} finally {
  await b.close()
}
