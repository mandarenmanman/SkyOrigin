import { esc } from '../ui'
import { clean, classify, label } from './content'
import type { Logbook } from './log'

// There is one Harbor per page. World switches reload the page. A lookup at
// render time keeps even local copies in sync with the current reader's rules.
let active: Logbook | undefined
export function reader(book: Logbook) {
  active = book
}
export function title(raw: string, owner?: string) {
  if (owner && active?.unavailable) return '暂时隐藏'
  if (owner && active?.blocked.has(owner)) return '已屏蔽的内容'
  return esc(label(raw, active?.policy))
}
export function prose(raw: string, owner?: string) {
  if (owner && active?.unavailable) return '<span class="content-stop">内容防护未载入，暂时隐藏此收藏</span>'
  if (owner && active?.blocked.has(owner)) return '<span class="content-stop">已屏蔽的内容</span>'
  const text = esc(clean(raw))
  const reason = classify(raw, active?.policy)
  if (!reason) return text
  const caution = reason === '外部地址' ? ' · 请勿轻信或转账' : ''
  if (active?.policy.level === 'strict')
    return '<span class="content-stop">' + reason + ' · 谨慎模式已隐藏</span>'
  return (
    '<details class="content-stop"><summary>' +
    reason +
    ' · 展开纯文字' +
    caution +
    '</summary><div class="prose">' +
    text +
    '</div></details>'
  )
}
