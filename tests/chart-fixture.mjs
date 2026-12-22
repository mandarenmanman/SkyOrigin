// Only use with a new test profile. These keys are unrelated to player saves.
export async function addChart(p, cards) {
  await p.page.evaluate(
    (rows) =>
      new Promise((resolve, reject) => {
        const db = indexedDB.open('skyorigin.harbor.pq1', 1)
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
}
