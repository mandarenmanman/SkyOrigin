// Apply to a local presentation copy only. Signed originals and evidence remain unchanged.
export type Level = 'standard' | 'strict' | 'manual'
export type Policy = { level: Level; words: string[] }
const invisible =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu
const combining = /\p{M}{4,}/gu
export function clean(text: string) {
  return text.normalize('NFC').replace(invisible, '').replace(combining, '')
}
const fold = (s: string) =>
  clean(s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{Z}\p{P}\p{S}\p{M}\s]+/gu, '')
export function wordList(raw: string) {
  const words = [
    ...new Set(
      raw
        .split(/[\n,，、]+/)
        .map((w) => w.trim())
        .filter(Boolean),
    ),
  ]
  if (words.length > 40 || words.some((w) => w.length > 24 || !fold(w)))
    throw Error('最多 40 个过滤词，每个不超过 24 字，请包含文字或数字。')
  return words
}
const link =
  /(?:\b(?:https?|ftp|file|javascript|data)\s*:|(?:www\s*\.|(?:[a-z\d-]{1,63}\.){1,6}(?:com|net|org|cn|io|xyz|top|vip|app|me|cc|site|info|link|co|ru|gg|dev|shop|online|club|live))\b|(?:\d{1,3}\.){3}\d{1,3}(?:[:/]|$))/iu
const contact = /(?:加(?:我|微|v|群|qq)|vx号|私聊返利|微信号|扣扣群|扫码领|(?:^|\D)1[3-9]\d{9}(?!\d))/iu
const danger =
  /(?:刷单|裸聊|约炮|开房服务|色情|成人视频|黄色网站|博彩|赌博|网络赌场|高额返现|免费领钱|代充返利|你去死|傻逼|操你妈|fuckyou|自杀教程|出售毒品|血腥处决|虐杀)/iu
const boundary =
  /(?:仇恨|成人|暴力|血腥|杀人|恐怖|酗酒|脏话|辱骂|转账|账户密码|验证码|银行卡|联系方式|手机号)/u
const defaults: Policy = { level: 'standard', words: [] }
export function classify(raw: string, policy: Policy = defaults) {
  const safe = clean(raw)
  const normalized = safe.normalize('NFKC').toLowerCase()
  const flat = fold(normalized)
  if (raw !== safe && raw.normalize('NFC') !== safe) return '隐藏或异常字符'
  if (
    link.test(normalized.replace(/\s*\.\s*/g, '.')) ||
    /(?:https?:\/\/|www\.)/iu.test(normalized.replace(/\s+/gu, ''))
  )
    return '外部地址'
  if (policy.words.some((w) => flat.includes(fold(w)))) return '自定义过滤词'
  if (contact.test(flat)) return '引流或联系方式'
  if (danger.test(flat)) return '敏感用语'
  if (policy.level === 'strict' && boundary.test(flat)) return '谨慎模式'
  return ''
}
export function label(raw: string, policy: Policy = defaults, fallback = '已隐藏名称') {
  const title = clean(raw).replace(/\s+/gu, ' ').trim()
  return !title || classify(raw, policy) ? fallback : title
}
export function checkPublic(raw: string, what: string, max: number) {
  const reason = classify(raw)
  if (reason || !raw.trim() || raw.length > max || /[\r\n\t]/.test(raw))
    throw new Error(
      what + (reason ? '包含' + reason + '，请修改后再试。' : '需填写 1 到 ' + max + ' 字的单行文字。'),
    )
  return raw.trim()
}

// Identity-scoped budgets. Data transfer, escrow settlement and heartbeat frames
// do not compete for the discovery budget. Reconnecting doesn't refill it.
const budgets = {
  card: [16, 60],
  entry: [15, 60],
  contact: [8, 60],
  mail: [24, 60],
  passage: [40, 60],
  profile: [8, 60],
  letter: [36, 30],
  order: [48, 60],
  knock: [5, 60],
} as const
export class Breakwater {
  private windows = new Map<string, { left: number; at: number }>()
  dropped = 0
  allow(key: string, kind: keyof typeof budgets, now = Date.now()) {
    const id = kind + '/' + key
    const [size, seconds] = budgets[kind]
    const last = this.windows.get(id)
    if (!last && this.windows.size >= 2048) {
      for (const [k, w] of this.windows) if (now - w.at > 120000) this.windows.delete(k)
      if (this.windows.size >= 2048) {
        this.dropped++
        return false
      }
    }
    const left = last
      ? Math.min(size, last.left + (Math.max(0, now - last.at) * size) / (seconds * 1000))
      : size
    if (left < 1) {
      this.dropped++
      return false
    }
    this.windows.set(id, { left: left - 1, at: now })
    return true
  }
}
