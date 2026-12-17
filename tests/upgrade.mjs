import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile, readFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const old = resolve(process.argv[2] ?? 'dist/SkyOrigin-v0.2.0.zip')
assert.equal(
  createHash('sha256')
    .update(await readFile(old))
    .digest('hex'),
  '205524d9fd62b077b88841f61e3ec51853671d400c27f8ed404f8efa2c003723',
)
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
  await p.getByText(/v0\.2/).waitFor()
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
  await p.getByText(/v0\.3\.0/).waitFor()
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
    'v0.2.0 → v0.3.0 same-path upgrade keeps the account key, island id, repairs, materials, private page and album. New signed shift settled.',
  )
} finally {
  await b.close()
}
