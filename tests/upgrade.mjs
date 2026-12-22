import { chromium } from 'playwright-core'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, writeFile, readFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import assert from 'node:assert/strict'

const old = resolve(process.argv[2] ?? 'dist/SkyOrigin-v0.7.0.zip')
const previous =
  createHash('sha256')
    .update(await readFile(old))
    .digest('hex') === '3fdfddd9567ed8ebaa889c0c9cbdc29b86ab570b0a239ecf71fc48df0554b84d'
    ? '0.7.0'
    : undefined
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
  const data = (key = 'skyorigin.home.pq1') => p.evaluate((k) => JSON.parse(localStorage.getItem(k)), key)
  const oldData = () => data('skyorigin.home.v1')
  await go()
  await click('settings')
  await p.getByText('v' + previous).waitFor()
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
  for (const id of ['journal', 'dock', 'net:chart', 'net:offer']) await click(id)
  const legacyOffer = await p.locator('#outgoing').inputValue()
  assert.equal(JSON.parse(legacyOffer).protocol, 'SkyOrigin/0.1')
  const beforeUnload = await oldData()
  await p.addInitScript(() => {
    if (location.protocol === 'file:') window.beforeBoot = localStorage.getItem('skyorigin.home.v1')
  })
  const previousSave = beforeUnload
  assert.ok(previousSave.repaired)
  assert.equal(previousSave.notes[0].title, '上一版的手稿')
  assert.equal(await data(), null)
  await p.goto('about:blank')
  await copyFile('dist/index.html', index)
  await go()
  await click('settings')
  await p.getByText('v' + current).waitFor()
  await click('close')
  // The old build saves its final play time during pagehide. Read its exact
  // last snapshot before any code from the new build can touch storage.
  const lastOld = await p.evaluate(() => JSON.parse(window.beforeBoot))
  assert.deepEqual({ ...lastOld, seconds: previousSave.seconds }, previousSave)
  const currentKey = await key()
  assert.notEqual(currentKey, original)
  // Exercise the actual v0.7.0 sender and the current receiver. Refuse
  // the legacy offer before consent, SDP import or any ICE gathering.
  await p.evaluate(() => {
    const Native = RTCPeerConnection
    window.starts = 0
    window.RTCPeerConnection = class extends Native {
      constructor(...args) {
        super(...args)
        window.starts++
      }
    }
  })
  for (const id of ['journal', 'dock', 'net:chart', 'net:import']) await click(id)
  await p.fill('#incoming', legacyOffer)
  await click('net:inspect')
  await p.getByText('协议版本不兼容', { exact: false }).first().waitFor()
  assert.equal(await p.locator('[data-do="net:confirm"]').count(), 0)
  assert.equal(await p.evaluate(() => window.starts), 0)
  await click('close')
  assert.deepEqual(await oldData(), lastOld)
  const now = await data()
  assert.notEqual(now.id, previousSave.id)
  const stored = await p.evaluate(async (id) => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open('skyorigin.harbor.pq1')
      open.onsuccess = () => resolve(open.result)
      open.onerror = () => reject(open.error)
    })
    try {
      const item = await new Promise((resolve, reject) => {
        const req = db
          .transaction('records')
          .objectStore('records')
          .get('key:' + id)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error)
      })
      return [
        item.secret.algorithm.name,
        item.secret.extractable,
        item.box.wrapping.algorithm.name,
        item.box.wrapping.extractable,
        item.box.wrapped.byteLength,
      ]
    } finally {
      db.close()
    }
  }, now.id)
  assert.deepEqual(stored, ['Ed25519', false, 'AES-GCM', false, 4048])
  assert.equal(now.repaired, false)
  assert.equal(now.notes.length, 0)
  await click('profile')
  await click('album')
  assert.equal(await p.getByText(/旧版画廊/).count(), 0)
  await click('close')
  await click('field')
  await click('job:field')
  await click('goal')
  await click('job:repair')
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
  await go()
  assert.equal(await key(), currentKey)
  assert.equal((await data()).id, now.id)
  assert.deepEqual(await oldData(), lastOld)
  await p.goto('about:blank')
  await writeFile(index, initial)
  await go()
  assert.equal(await key(), original)
  assert.equal((await data()).id, now.id)
  assert.equal((await oldData()).id, previousSave.id)
  await click('profile')
  await click('album')
  await p
    .getByText(/旧版画廊/)
    .first()
    .waitFor()
  assert.deepEqual(errors, [])
  console.log(
    'v' +
      previous +
      ' → v' +
      current +
      ' rejected legacy offer before ICE, isolated identity, home, drafts, private album, fresh signed shift, reload and original game reopening OK',
  )
} finally {
  await b.close()
}
