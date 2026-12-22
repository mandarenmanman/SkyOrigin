import { createIdentity, hash, utf8, worldId, practice, type Identity } from './protocol.ts'

// Ed25519 and AES wrapping keys are non-extractable. The ML-DSA key is stored wrapped. Never export the identity.
let database: Promise<IDBDatabase> | undefined
function open() {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('skyorigin.harbor.pq1', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('records')
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('请关闭其他云港窗口后重试'))
    request.onsuccess = () => resolve(request.result)
  })
  return database
}

export async function record<T>(
  key: string,
  update?: (old: T | undefined) => T | undefined,
): Promise<T | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', update ? 'readwrite' : 'readonly')
    const store = tx.objectStore('records')
    const read = store.get(key)
    let result: T | undefined
    read.onsuccess = () => {
      result = read.result
      if (!update) return
      try {
        const next = update(result)
        if (next === undefined) store.delete(key)
        else if (next !== result) store.put(next, key)
        result = next
      } catch (e) {
        tx.abort()
        reject(e)
      }
    }
    tx.onabort = () => reject(tx.error ?? new Error('云港存储不可用'))
    tx.oncomplete = () => resolve(result)
  })
}
export async function identity(islandId: string): Promise<Identity> {
  const slot = 'key:' + islandId
  const current = await record<Identity>(slot)
  if (current) return current
  const fresh = await createIdentity(islandId)
  return (await record<Identity>(slot, (existing) => existing ?? fresh))!
}
export async function revision(key: string, body: unknown) {
  const digest = await hash(utf8.encode(JSON.stringify(body)))
  const saved = await record<{ digest: string; seq: number }>(scope() + 'rev:' + key, (old) =>
    old?.digest === digest ? old : { digest, seq: (old?.seq ?? 0) + 1 },
  )
  return saved!.seq
}
const scope = () => (worldId === practice ? '' : worldId + ':')
export const readRecord = <T>(key: string) => record<T>(scope() + 'data:' + key)
export const saveRecord = <T>(key: string, data: T | undefined) =>
  record<T>(scope() + 'data:' + key, () => data)
export async function rememberEdition(key: string, seq: number, signature: string) {
  const result = await record<{ seq: number; signature: string }>(scope() + 'data:latest:' + key, (old) => {
    if (old && old.seq >= seq) return old
    return { seq, signature }
  })
  return result?.seq === seq && result.signature === signature
}
