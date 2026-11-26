// Display-side derivations from a GameView.

import { type BidCall, type GameView, type ModeRules, type Phase, type RoundResult, trumpName } from '../../shared/game/index.ts'
import { type Names, contractText } from './names.ts'

/** The seat the table is waiting on, if it is waiting on one person. */
export function activeSeat(g: GameView): number | null {
  switch (g.activePhase) {
    case 'bidding':
    case 'playing':
    case 'halfCourtPlay':
      return g.currentTurn
    case 'chooseTrump':
    case 'dealerTrumpMode':
    case 'halfCourtTrump':
    case 'fullCourtTrump':
      return g.contract?.declarer ?? null
    default:
      return null
  }
}

const WAITING_ON = (m: ModeRules): Partial<Record<Phase, string>> => ({
  bidding: 'Bidding',
  chooseTrump: 'Choosing trump',
  dealerTrumpMode: `Bid ${m.forcedBid} (compulsory): choosing how trump is set`,
  halfCourtTrump: 'Half court: choosing trump',
  fullCourtTrump: 'Full court: choosing trump',
})

/** Whole seconds left on the turn timer, or null when there is no countdown to show. */
export function secondsLeft(g: GameView, now: number): number | null {
  const t = g.timer
  if (!t || t.kind !== 'turn') return null
  const ms = t.dueAt === null ? t.remainingMs ?? 0 : t.dueAt - now
  return Math.max(0, Math.ceil(ms / 1000))
}

export function turnBanner(g: GameView, names: Names, m: ModeRules): { title: string; subtitle: string } {
  const seat = activeSeat(g)
  if (seat !== null) {
    const title = names.isMe(seat) ? 'Your turn' : `${names.name(seat)}'s turn`
    if (g.twentyEight && (g.activePhase === 'chooseTrump' || g.activePhase === 'halfCourtTrump')) {
      return { title, subtitle: g.activePhase === 'halfCourtTrump' ? 'Half court: hiding a trump card' : 'Hiding a trump card' }
    }
    if (g.twentyEight && g.activePhase === 'bidding') {
      return { title, subtitle: g.forcedDealerTurn ? `Everyone passed: the dealer must bid ${m.forcedBid} or call Half court` : 'Bidding points (until three pass in a row)' }
    }
    if (g.activePhase === 'playing' || g.activePhase === 'halfCourtPlay') {
      const n = Math.min(g.tricksPlayed + 1, g.totalTricks)
      return { title, subtitle: `Trick ${n} of ${g.totalTricks}${g.trick.length === 0 ? ' · leads' : ''}` }
    }
    if (g.activePhase === 'bidding' && g.forcedDealerTurn) {
      return { title, subtitle: `Everyone passed: the dealer must bid ${m.forcedBid} or call Half court` }
    }
    return { title, subtitle: WAITING_ON(m)[g.activePhase] ?? '' }
  }
  switch (g.activePhase) {
    case 'dealing1': return { title: 'Dealing', subtitle: `First ${m.cardsPerDeal} cards each` }
    case 'dealing2': return { title: 'Dealing', subtitle: `The remaining ${m.cardsPerDeal} cards each` }
    case 'blindTrumpReveal': return { title: 'Blind trump', subtitle: `Revealing one of ${names.isMe(g.dealer) ? 'your' : `${names.name(g.dealer)}'s`} new cards…` }
    case 'fullCourtCall': return { title: 'Full court?', subtitle: 'Everyone answers at once. First to call gets it.' }
    case 'roundOver': return { title: 'Round over', subtitle: 'Click Ready for the next round' }
    default: return { title: '', subtitle: '' }
  }
}

export function bidCallText(b: BidCall): string {
  if (b.call === 'pass') return 'Pass'
  if (b.call === 'halfCourt') return 'Half court'
  return b.forced ? `Bid ${b.amount} (compulsory)` : `Bid ${b.amount}`
}

/** Why a failed number bid stopped early, e.g. "Team B won 4 tricks - Team A's bid of 5 can no longer be made". */
export function earlyEndReason(r: RoundResult, team: (t: 'A' | 'B') => string): string | null {
  if (!r.endedEarly || r.bid === null) return null
  const other = r.team === 'A' ? 'B' : 'A'
  const n = r.tricksWon[other]
  return `${team(other)} won ${n} trick${n === 1 ? '' : 's'} - ${team(r.team)}'s bid of ${r.bid} can no longer be made`
}

/** One-line description of the contract, e.g. "Tarun bid 5 (compulsory) - blind trump". */
export function contractLine(g: GameView, names: Names): string | null {
  const c = g.contract
  if (!c) return null
  const who = names.label(c.declarer)
  const team = names.team(c.team)
  if (g.twentyEight) {
    const t = g.twentyEight
    const trump = t.trumpHidden ? 'trump hidden' : g.trump ? trumpName(g.trump) : null
    const what = c.type === 'bid' ? `bid ${c.bid}${c.forced ? ' (compulsory)' : ''}` : `called ${contractText(c.type, null)}`
    return `${who} (${team}) ${what}${trump ? ` - ${trump}` : ''}`
  }
  if (c.type === 'bid' && c.forced) {
    if (g.blindTrump) return `${who} bid ${c.bid} (compulsory) - blind trump`
    if (g.trump) return `${who} bid ${c.bid} (compulsory) - chose ${trumpName(g.trump)}`
    return `${who} bid ${c.bid} (compulsory)`
  }
  if (c.type === 'bid') {
    return `${who} (${team}) ${contractText(c.type, c.bid)}${g.trump ? ` - ${trumpName(g.trump)}` : ''}`
  }
  return `${who} (${team}) called ${contractText(c.type, null)}${g.trump !== null && g.activePhase !== 'fullCourtTrump' ? ` - ${trumpName(g.trump)}` : ''}`
}
