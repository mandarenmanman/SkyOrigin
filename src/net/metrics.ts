import type { TurnLimit, TurnMode } from './turn.ts'

// Deliberately excludes account data, peer addresses, raw errors, content and SDP.
export type Route = 'file' | 'signal'
export type Stage = 'gathering' | 'exchanging' | 'checking' | 'connected' | 'ended' | 'failed' | 'cancelled'
export type Method = 'file' | 'community' | 'local' | 'public' | 'passage'
export type CandidateKind = 'unknown' | 'host' | 'srflx' | 'prflx' | 'relay'
export function candidateKind(value: unknown): CandidateKind {
  return value === 'host' || value === 'srflx' || value === 'prflx' || value === 'relay' ? value : 'unknown'
}
const transfer = () => ({ sent: 0, received: 0, sentBytes: 0, receivedBytes: 0 })
function trace(route: Route, method: Method, probe: boolean) {
  return {
    route,
    // Keep the existing four-browser report schema. These labels are for the on-device panel only.
    path: {
      method,
      probe,
      recovering: false,
      restored: 0,
      reconnected: false,
      roundTrip: undefined as number | undefined,
      turn: undefined as TurnMode | undefined,
      turnLimit: undefined as TurnLimit | undefined,
      relayProtocol: 'unknown' as 'unknown' | 'udp' | 'tcp' | 'tls',
      localRelay: false,
      remoteRelay: false,
      local: 'unknown' as CandidateKind,
      remote: 'unknown' as CandidateKind,
      localMapping: false,
      remoteMapping: false,
      gathering: 'pending' as 'pending' | 'complete' | 'partial' | 'failed',
    },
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
  begin(via: Route, method: Method = via === 'file' ? 'file' : 'community', probe = false) {
    const a = trace(via, method, (method === 'public' || method === 'passage') && probe)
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
      // Discovery closes automatically after pairing. Its traffic still belongs to this report.
      mode:
        enabled ||
        Object.values(this.signal).some((n) => n > 0) ||
        this.attempts.some((a) => a.route === 'signal')
          ? 'opt-in'
          : 'strict',
      rejectedFiles: this.rejectedFiles,
      cards: { ...this.cards },
      signal: { ...this.signal },
      direct: this.attempts.map(({ path, ...counters }) => counters),
    }
  }
}
