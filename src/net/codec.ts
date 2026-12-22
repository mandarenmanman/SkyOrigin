export const utf8 = new TextEncoder()
export function encode(bytes: Uint8Array) {
  let text = ''
  for (let i = 0; i < bytes.length; i += 16384) text += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '')
}
export function decode(text: string) {
  if (!/^[\w-]+$/.test(text)) throw new Error('无效的编码')
  const data = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const bytes = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i)
  if (encode(bytes) !== text) throw new Error('编码格式不匹配')
  return bytes
}
export const nonce = () => encode(crypto.getRandomValues(new Uint8Array(16)))
export const hash = async (bytes: Uint8Array<ArrayBuffer>) =>
  encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
export function sized(value: unknown, n: number): value is string {
  if (typeof value !== 'string' || value.length !== Math.ceil((n * 4) / 3)) return false
  try {
    return decode(value).length === n
  } catch {
    return false
  }
}
