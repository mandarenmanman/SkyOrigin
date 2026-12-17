// Deliberately excludes account data, peer addresses, raw errors, content and SDP.
export type Route = 'file' | 'signal'
export type Stage = 'gathering' | 'exchanging' | 'checking' | 'connected' | 'ended' | 'failed' | 'cancelled'
const transfer = () => ({ sent: 0, received: 0, sentBytes: 0, receivedBytes: 0 })
function trace(route: Route) {
  return {
    route,
    stage: 'gathering' as Stage,
    failure: '',
    transport: 'unknown' as 'unknown' | 'udp' | 'tcp',
    handshakeMs: 0,
    ...transfer(),
    cardsOut: 0,
    cardsIn: 0,
  }
}
export type Attempt = ReturnType<typeof trace>
const relay = () => ({
  ...transfer(),
  attempted: 0,
  probed: 0,
  authenticated: 0,
  registrations: 0,
  requests: 0,
  failures: 0,
})
const cards = () => ({ accepted: 0, stale: 0, duplicate: 0, missing: 0, invalid: 0, conflict: 0 })
export class Metrics {
  signal = relay()
  cards = cards()
  rejectedFiles = 0
  attempts: Attempt[] = []
  begin(via: Route) {
    const a = trace(via)
    this.attempts.unshift(a)
    this.attempts.length = Math.min(16, this.attempts.length)
    return a
  }
  reset() {
    Object.assign(this.signal, relay())
    this.cards = cards()
    this.rejectedFiles = 0
    this.attempts = this.attempts.filter((a) => !['failed', 'cancelled', 'ended'].includes(a.stage))
    for (const a of this.attempts) Object.assign(a, transfer(), { cardsOut: 0, cardsIn: 0 })
  }
  report(enabled: boolean) {
    return {
      format: 'SkyOrigin/ConnectionReport-1',
      mode: enabled ? 'opt-in' : 'strict',
      rejectedFiles: this.rejectedFiles,
      cards: { ...this.cards },
      signal: { ...this.signal },
      direct: this.attempts.map((a) => ({ ...a })),
    }
  }
}
