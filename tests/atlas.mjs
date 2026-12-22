import assert from 'node:assert/strict'
import { player, finish } from './peers.mjs'
import { createIdentity, makeCard } from '../src/net/protocol.ts'
import { addChart } from './chart-fixture.mjs'
let p
const frame = () =>
  p.page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
  )
const zoom = async () => Number.parseInt(await p.$('.sea-scale').textContent(), 10)
const box = async () => p.$('.sea').boundingBox()
const center = async () => {
  const b = await box()
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
}
const point = async () =>
  p.$('[data-marker="0"]').evaluate((e) => {
    const b = e.getBoundingClientRect()
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
  })
try {
  p = await player('晴川港')
  await p.net()
  await p.publish()
  const names = [
    '鹤鸣岛',
    '茶溪谷',
    '翠屏山',
    '溪亭',
    '长安渡',
    '枫桥岛',
    '听雨岛',
    '清风岛',
    '枕月居',
    '望海台',
    '一叶舟',
    '琵琶洲',
    '蓬莱阁',
    '疏影',
    '常青岛',
    '曦月岛',
    '归云岛',
    '落霞水榭',
  ]
  const cards = await Promise.all(
    names.map(async (name, i) => makeCard(await createIdentity('test-' + i), name, 1)),
  )
  await addChart(p, cards)
  await p.page.reload()
  await p.settle()
  await p.click('journal')
  await p.click('dock')
  await p.click('atlas:home')
  await frame()
  assert.equal(await p.$('.sky-pin').count(), 19)
  assert.equal(await zoom(), 100)
  await p.capture('atlas-18')
  const start = await point()
  const c = await center()
  assert.ok(Math.abs(start.x - c.x) < 2)
  await p.page.mouse.move(c.x, c.y)
  await p.page.mouse.down()
  await p.page.mouse.move(c.x - 139, c.y + 21, { steps: 6 })
  await p.page.mouse.up()
  await frame()
  assert.ok(Math.abs((await point()).x - start.x + 139) < 3, 'drag a marker without selecting it')
  assert.equal(await p.$('.sky-home').getAttribute('aria-pressed'), 'true')
  await p.page.mouse.move(c.x + 72, c.y)
  await p.page.mouse.wheel(0, -175)
  await frame()
  assert.ok((await zoom()) > 100)
  await p.$('[data-zoom="home"]').click()
  await frame()
  assert.equal(await zoom(), 100)
  const sea = p.$('.sea')
  await sea.focus()
  await p.page.keyboard.press('ArrowRight')
  await frame()
  assert.ok(Math.abs((await point()).x - start.x + 58) < 3)
  await p.page.keyboard.press('Home')
  await frame()
  await p.$('[data-marker="1"]').click()
  await p.$('.airmail').waitFor()
  await p.capture('atlas-airship')
  await p.page.emulateMedia({ reducedMotion: 'reduce' })
  await frame()
  assert.equal(await p.$('.airmail').isVisible(), false)
  await p.$('[data-marker="1"]').click()
  await frame()
  assert.equal(await p.$('.airmail').isVisible(), false)
  await p.$('[data-do^="port:star:"]').click()
  await p.click('atlas:layer:favorite')
  assert.equal(await p.$('.sky-pin').count(), 2)
  await p.click('atlas:layer:all')
  await frame()
  const probes = []
  for (const [width, height] of [
    [1024, 768],
    [768, 1024],
    [680, 390],
    [568, 320],
    [320, 568],
    [360, 640],
    [390, 844],
  ]) {
    await p.page.setViewportSize({ width, height })
    await frame()
    await p.$('[data-zoom="home"]').click()
    await frame()
    assert.equal(await zoom(), 100)
    await p.capture('atlas-' + width)
    const probe = await p.page.evaluate(() => {
      const wrap = document.querySelector('.sea').getBoundingClientRect()
      const inside = ({ x, y }) =>
        x > wrap.left + 1 && x < wrap.right - 1 && y > wrap.top + 1 && y < wrap.bottom - 1
      const all = [...document.querySelectorAll('.sky-pin:not([hidden])')]
        .map((node) => {
          const r = node.getBoundingClientRect()
          return { node, x: r.left + r.width / 2, y: r.top + r.height / 2 }
        })
        .filter(inside)
      const blocked = all
        .filter((p) => !p.node.contains(document.elementFromPoint(p.x, p.y)))
        .map((p) => p.node.dataset.marker)
      const buttons = [
        ...document.querySelectorAll('.map-choices button,.map-layers button,.map-count'),
      ].filter((b) => b.getBoundingClientRect().right > innerWidth)
      const dlg = document.querySelector('#dialog')
      return {
        width: innerWidth,
        visible: all.length,
        blocked,
        overflow: buttons.length,
        scroll: dlg.querySelector('.pane').scrollHeight - dlg.querySelector('.pane').clientHeight,
      }
    })
    assert.equal(probe.overflow, 0)
    assert.ok(probe.scroll <= 2, JSON.stringify(probe))
    assert.deepEqual(probe.blocked, [])
    probes.push(probe)
  }
  console.log(JSON.stringify(probes))
  const centerAfter = await center()
  const dev = await p.page.context().newCDPSession(p.page)
  await dev.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })
  const fingers = (r) =>
    [1, -1].map((side, id) => ({ x: centerAfter.x + side * r, y: centerAfter.y, id, radiusX: 3, radiusY: 3 }))
  const touch = (type, touchPoints = []) => dev.send('Input.dispatchTouchEvent', { type, touchPoints })
  await touch('touchStart', fingers(42))
  for (const span of [48, 54, 60, 70, 82]) {
    await touch('touchMove', fingers(span))
    await frame()
  }
  await touch('touchEnd')
  await frame()
  assert.ok((await zoom()) > 160, 'two touch zoom')
  assert.equal(await p.$('.sky-home').getAttribute('aria-pressed'), 'true')
  await dev.detach()
  console.log(
    '18 real signed offline pins, seven viewport changes, drag, wheel, keyboard, multi-touch, motion opt-out and favorite filter verified.',
  )
} catch (e) {
  if (p) await p.capture('atlas-failure').catch(() => {})
  throw e
} finally {
  await finish()
}
