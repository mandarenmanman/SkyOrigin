import { decode, encode, parse, positive, utf8, type Data } from './protocol.ts'

// One ordered, bounded JSON object per stream. The caller checks the message
// type, identity, sequence and application signature separately.
export const blockLimit = 2 * 1024 * 1024
const slice = 12288
export function* blocks(value: object, tooLarge: string) {
  const bytes = utf8.encode(JSON.stringify(value))
  if (bytes.length > blockLimit) throw new Error(tooLarge)
  for (let offset = 0; offset < bytes.length; offset += slice)
    yield { size: bytes.length, offset, data: encode(bytes.subarray(offset, offset + slice)) }
}
export class BlockReader {
  private buffer?: Uint8Array<ArrayBuffer>
  private offset = 0
  receive(m: Data) {
    if (
      !positive(m.size) ||
      m.size > blockLimit ||
      m.offset !== this.offset ||
      typeof m.data !== 'string' ||
      m.data.length > 16384
    )
      throw new Error('分块长度或顺序错误。')
    const part = decode(m.data)
    if (!part.length || this.offset + part.length > m.size || (this.buffer && m.size !== this.buffer.length))
      throw new Error('分块大小不一致。')
    this.buffer ??= new Uint8Array(m.size)
    this.buffer.set(part, this.offset)
    this.offset += part.length
    if (this.offset < m.size) return
    const data = this.buffer
    this.buffer = undefined
    this.offset = 0
    return parse(new TextDecoder('utf-8', { fatal: true }).decode(data), blockLimit)
  }
}
