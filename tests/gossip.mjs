import assert from 'node:assert/strict'
import { player, pair, finish } from './peers.mjs'
import { createIdentity, makeCard } from '../src/net/protocol.ts'

// Populate two test-only charts with different signed, offline islands. The app
// verifies every stored card at startup. The timer and WebRTC are both real.
async function populate(p, prefix) {
  await p.net()
  await p.publish()
  const cards = []
  for (let i = 1; i <= 12; i++) {
    const owner = await createIdentity(prefix + '-' + i)
    cards.push(await makeCard(owner, prefix + '岛' + i, 1))
  }
  await p.page.evaluate(
    (rows) =>
      new Promise((resolve, reject) => {
        const db = indexedDB.open('skyorigin.harbor', 1)
        db.onsuccess = () => {
          const tx = db.result.transaction('records', 'readwrite')
          const store = tx.objectStore('records')
          const cursor = store.openCursor()
          cursor.onsuccess = () => {
            const record = cursor.result
            if (!record) return
            if (String(record.key).startsWith('data:sky-lake-01:chart:')) {
              const config = record.value
              config.cards = rows
              for (const card of rows) config.members.push({ islandId: card.islandId, key: card.owner })
              record.update(config)
            }
            record.continue()
          }
          tx.oncomplete = () => {
            db.result.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
        }
        db.onerror = () => reject(db.error)
      }),
    cards,
  )
  await p.page.reload()
  await p.settle()
  await p.net()
  await p.page.getByText(prefix + '岛12', { exact: true }).waitFor()
}
const sent = async (p) => (await p.lines()).filter((m) => m.type === 'card')
const waitForBatch = (p, n, timeout) =>
  p.page.waitForFunction((count) => window.transcript.filter((m) => m.type === 'card').length >= count, n, {
    timeout,
    polling: 250,
  })
try {
  const a = await player('东海岛')
  const b = await player('西海岛')
  await Promise.all([populate(a, 'east'), populate(b, 'west')])
  await pair(a, b)
  for (const p of [a, b]) {
    await waitForBatch(p, 6, 10000)
    const batch = await sent(p)
    assert.equal(batch.length, 6)
    assert.equal(batch[0].island, p.id)
  }
  console.log('N07 initial exchange verified. Waiting for the real five-minute broadcast interval.')
  await Promise.all([a, b].map((p) => waitForBatch(p, 9, 335000)))
  for (const [p, other] of [
    [a, b],
    [b, a],
  ]) {
    const cards = await sent(p)
    assert.equal(cards.length, 9)
    assert.equal(new Set(cards.map((m) => m.island)).size, 9)
    assert.equal(cards.filter((m) => m.island === other.id).length, 0)
    const delay = cards[6].at - cards[0].at
    assert.ok(delay >= 295000 && delay < 335000, 'five minute clock outside expected tolerance')
    assert.deepEqual(new Set((await p.lines()).map((m) => m.type)), new Set(['hello', 'proof', 'card']))
    console.log(
      'N07 one own, five introductions, three more after ' +
        Math.round(delay / 1000) +
        ' seconds. No duplicates or game data.',
    )
  }
} finally {
  await finish()
}
