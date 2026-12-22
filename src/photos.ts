import { practice, worldId } from './net/protocol.ts'
export interface Photo {
  id: string
  rank?: number
  url: string
  title: string
  note: string
  at: number
  published: boolean
  cover: boolean
}

// Numeric keys let IndexedDB find the previous cover without loading the entire album.
type Row = Omit<Photo, 'cover'> & { cover: 0 | 1 }

function album<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(
      worldId === practice ? 'skyorigin.photos.pq1' : 'skyorigin.photos.pq1.' + worldId,
      1,
    )
    let blocked = false
    open.onupgradeneeded = () => {
      if (blocked) return open.transaction?.abort()
      const store = open.result.createObjectStore('photos', { keyPath: 'id' })
      store.createIndex('cover', 'cover')
    }
    open.onerror = () => reject(open.error)
    open.onblocked = () => {
      blocked = true
      reject(new Error('请关闭其他已打开的相册后重试'))
    }
    open.onsuccess = () => {
      const db = open.result
      if (blocked) return db.close()
      let tx: IDBTransaction | undefined
      try {
        tx = db.transaction('photos', mode)
        tx.onabort = () => reject(tx?.error ?? new Error('相册操作中断'))
        const request = run(tx.objectStore('photos'))
        tx.oncomplete = () => resolve(request.result)
      } catch (error) {
        tx?.abort()
        reject(error)
      } finally {
        db.close()
      }
    }
  })
}

export async function loadPhotos(): Promise<Photo[]> {
  const rows: Row[] = await album('readonly', (store) => store.getAll())
  return rows
    .sort((a, b) => (b.rank ?? b.at) - (a.rank ?? a.at))
    .map((row) => ({ ...row, cover: row.cover === 1 && row.published }))
}

export async function reorderPhoto(id: string, dir: 1 | -1) {
  await album('readwrite', (store) => {
    const request = store.getAll()
    request.onsuccess = () => {
      const rows: Row[] = request.result
      rows.sort((a, b) => (b.rank ?? b.at) - (a.rank ?? a.at))
      const list = rows.filter((row) => row.published)
      const index = list.findIndex((row) => row.id === id)
      const other = list[index + dir]
      if (index < 0 || !other) return
      const a = list[index]
      const i = rows.indexOf(a),
        j = rows.indexOf(other)
      ;[rows[i], rows[j]] = [other, a]
      const base = rows[0].at
      rows.forEach((row, k) => store.put({ ...row, rank: base - k }))
    }
    return request
  })
}

export async function savePhoto(photo: Photo): Promise<void> {
  const row: Row = { ...photo, cover: photo.published && photo.cover ? 1 : 0 }
  await album('readwrite', (store) => {
    if (row.cover) {
      const previous = store.index('cover').get(1)
      previous.onsuccess = () => {
        const old: Row | undefined = previous.result
        if (old && old.id !== row.id) store.put({ ...old, cover: 0 })
      }
    }
    return store.put(row)
  })
}

export async function deletePhoto(id: string): Promise<void> {
  await album('readwrite', (store) => store.delete(id))
}

export async function snapshot(canvas: HTMLCanvasElement): Promise<string> {
  if (!canvas.width || !canvas.height) throw new Error('画面还没准备好')
  const ratio = Math.min(1, 1920 / canvas.width, 1440 / canvas.height)
  let image = canvas
  if (ratio < 1) {
    image = document.createElement('canvas')
    image.width = Math.max(1, Math.round(canvas.width * ratio))
    image.height = Math.max(1, Math.round(canvas.height * ratio))
    const ctx = image.getContext('2d')
    if (!ctx) throw new Error('无法缩放画面')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(canvas, 0, 0, image.width, image.height)
  }
  const url = image.toDataURL('image/webp', 0.91)
  if (!url.startsWith('data:image/webp;base64,')) throw new Error('当前浏览器无法保存 WebP 照片')
  return url
}
