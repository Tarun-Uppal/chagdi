// Display-side derivations from a GameView.

import { type BidCall, type GameView, type Phase, trumpName } from '../../shared/game/index.ts'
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

const WAITING_ON: Partial<Record<Phase, string>> = {
  bidding: 'Bidding',
  chooseTrump: 'Choosing trump',
  dealerTrumpMode: 'Bid 5 (compulsory): choosing how trump is set',
  halfCourtTrump: 'Half court: choosing trump',
  fullCourtTrump: 'Full court: choosing trump',
}

export function turnBanner(g: GameView, names: Names): { title: string; subtitle: string } {
  const seat = activeSeat(g)
  if (seat !== null) {
    const title = names.isMe(seat) ? 'Your turn' : `${names.name(seat)}'s turn`
    if (g.activePhase === 'playing' || g.activePhase === 'halfCourtPlay') {
      const n = Math.min(g.tricksPlayed + 1, g.totalTricks)
      return { title, subtitle: `Trick ${n} of ${g.totalTricks}${g.trick.length === 0 ? ' · leads' : ''}` }
    }
    if (g.activePhase === 'bidding' && g.forcedDealerTurn) {
      return { title, subtitle: 'Everyone passed: the dealer must bid 5 or call Half court' }
    }
    return { title, subtitle: WAITING_ON[g.activePhase] ?? '' }
  }
  switch (g.activePhase) {
    case 'dealing1': return { title: 'Dealing', subtitle: 'First 4 cards each' }
    case 'dealing2': return { title: 'Dealing', subtitle: 'The remaining 4 cards each' }
    case 'blindTrumpReveal': return { title: 'Blind trump', subtitle: `Revealing one of ${names.isMe(g.dealer) ? 'your' : `${names.name(g.dealer)}'s`} new cards…` }
    case 'fullCourtCall': return { title: 'Full court?', subtitle: 'Everyone answers at once. First to call gets it.' }
    case 'handOver': return { title: 'Hand over', subtitle: 'Click Ready for the next hand' }
    default: return { title: '', subtitle: '' }
  }
}

export function bidCallText(b: BidCall): string {
  if (b.call === 'pass') return 'Pass'
  if (b.call === 'halfCourt') return 'Half court'
  return b.forced ? 'Bid 5 (compulsory)' : `Bid ${b.amount}`
}

/** One-line description of the contract, e.g. "Tarun bid 5 (compulsory) - blind trump". */
export function contractLine(g: GameView, names: Names): string | null {
  const c = g.contract
  if (!c) return null
  const who = names.label(c.declarer)
  const team = names.team(c.team)
  if (c.type === 'bid' && c.forced) {
    if (g.blindTrump) return `${who} bid 5 (compulsory) - blind trump`
    if (g.trump) return `${who} bid 5 (compulsory) - chose ${trumpName(g.trump)}`
    return `${who} bid 5 (compulsory)`
  }
  if (c.type === 'bid') {
    return `${who} (${team}) ${contractText(c.type, c.bid)}${g.trump ? ` - ${trumpName(g.trump)}` : ''}`
  }
  return `${who} (${team}) called ${contractText(c.type, null)}${g.trump !== null && g.activePhase !== 'fullCourtTrump' ? ` - ${trumpName(g.trump)}` : ''}`
}
