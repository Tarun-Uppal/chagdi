import {
  type Card, type ContractType, type RoundRecord, type PublicPlayer, type RoomNotice, type RoomSettings, type RoomView,
  type TeamId, type Trump,
  SUIT_SYMBOLS, rankLabel, suitOf, trumpName,
} from '../../shared/game/index.ts'

export interface Names {
  bySeat: (seat: number) => PublicPlayer | undefined
  /** Plain username for a seat. */
  name: (seat: number | null | undefined) => string
  /** Username with "(you)" appended for the viewer. */
  label: (seat: number | null | undefined) => string
  /** "Your" / "Tarun's" */
  possessive: (seat: number) => string
  isMe: (seat: number | null | undefined) => boolean
  team: (team: TeamId) => string
}

export function makeNames(view: RoomView): Names {
  const mySeat = view.game?.mySeat ?? null
  const bySeat = (seat: number) => view.players.find((p) => p.seat === seat)
  const name = (seat: number | null | undefined) => (seat == null ? '—' : bySeat(seat)?.username ?? `Seat ${seat + 1}`)
  const isMe = (seat: number | null | undefined) => seat != null && seat === mySeat
  return {
    bySeat,
    name,
    isMe,
    label: (seat) => (isMe(seat) ? `${name(seat)} (you)` : name(seat)),
    possessive: (seat) => (isMe(seat) ? 'Your' : `${name(seat)}'s`),
    team: (team) => view.teamNames[team],
  }
}

export const CONTRACT_NAMES: Record<ContractType, string> = {
  bid: 'Bid',
  halfCourt: 'Half court',
  fullCourt: 'Full court',
}

export function contractText(type: ContractType, bid: number | null, forced = false): string {
  if (type !== 'bid') return CONTRACT_NAMES[type]
  return forced ? `Bid ${bid} (compulsory)` : `Bid ${bid}`
}

export function trumpLabel(trump: Trump | null): string {
  if (trump === null || trump === 'none') return trumpName(trump)
  return `${SUIT_SYMBOLS[trump]} ${trumpName(trump)}`
}

export function shortCard(card: Card): string {
  return `${rankLabel(card)}${SUIT_SYMBOLS[suitOf(card)]}`
}

export function recordTrump(h: RoundRecord): string {
  return h.blindTrumpCard ? `${trumpLabel(h.trump)} (blind)` : trumpLabel(h.trump)
}

export function isRed(card: Card): boolean {
  const s = suitOf(card)
  return s === 'H' || s === 'D'
}

/** What every client announces for a host action, e.g. "Tarun turned the turn timer on (30s)". */
export function noticeText(n: RoomNotice): string {
  if (n.type === 'scoreReset') return `${n.byName} reset the score`
  if (!n.enabled) return `${n.byName} turned the turn timer off`
  if (!n.wasEnabled) return `${n.byName} turned the turn timer on (${n.seconds}s)`
  return `${n.byName} set the turn timer to ${n.seconds}s`
}

export function timerLabel(s: RoomSettings): string {
  return s.turnTimerEnabled ? `${s.turnTimeoutSeconds}s` : 'Off'
}

export function formatDuration(ms: number): string {
  const mins = Math.ceil(ms / 60_000)
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h}h ${m}m` : `${h}h`
}
