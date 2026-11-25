import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, type Room, applyGameAction, callHalfCourt, chooseTrump, dealInitial,
  getLegalMoves, pass, placeBid, playCard, startRound,
} from '../index.ts'
import { seeded, setHands, startedRoom } from './helpers.ts'

// Dealer is seat 5, so seat 0 (Team A) bids first.
// Everyone holds one card of each suit, so everyone can always follow suit.
const TEAM_A_SWEEP: Card[][] = [
  ['AS', '3H', '6D', 'AC'], // seat 0 (A)
  ['3S', '4H', '7D', '5C'], // seat 1 (B)
  ['4S', 'AH', '3D', '6C'], // seat 2 (A)
  ['5S', '5H', '4D', '7C'], // seat 3 (B)
  ['6S', '6H', 'AD', '3C'], // seat 4 (A)
  ['7S', '7H', '5D', '4C'], // seat 5 (B)
]
// Same, but seat 1 holds the Ace of Spades.
const TEAM_B_STEALS: Card[][] = TEAM_A_SWEEP.map((h) => h.slice())
TEAM_B_STEALS[0][0] = '3S'
TEAM_B_STEALS[1][0] = 'AS'

function biddingWith(hands: Card[][]): GameState {
  return setHands(dealInitial(startRound(1, 5, seeded(3))), hands)
}

/** Plays one trick; bySeat gives the card each seat plays. */
function playTrick(s: GameState, bySeat: Record<number, Card>): GameState {
  for (let i = 0; i < 6; i++) s = playCard(s, s.currentTurn!, bySeat[s.currentTurn!])
  return s
}

function roomAt(game: GameState): Room {
  return { ...startedRoom(), game } // seat i is player p{i}
}

describe('half court', () => {
  it('outranks a number bid and ends bidding immediately', () => {
    let s = biddingWith(TEAM_A_SWEEP)
    s = placeBid(s, 0, 8)
    s = callHalfCourt(s, 1)
    expect(s.phase).toBe('halfCourtTrump')
    expect(s.contract).toEqual({ type: 'halfCourt', declarer: 1, team: 'B', bid: null, forced: false })
    expect(() => pass(s, 2)).toThrow()
    expect(() => placeBid(s, 2, 8)).toThrow()
  })

  it('allows a trump suit or no trump; the declarer leads with the 4 cards already held', () => {
    for (const trump of ['S', 'none'] as const) {
      let s = callHalfCourt(biddingWith(TEAM_A_SWEEP), 0)
      expect(() => chooseTrump(s, 1, trump)).toThrow('Only the declarer')
      const deckBefore = s.deck.length
      s = chooseTrump(s, 0, trump)
      expect(s.trump).toBe(trump)
      expect(s.phase).toBe('halfCourtPlay')
      expect(s.currentTurn).toBe(0)
      expect(s.deck).toHaveLength(deckBefore) // no second deal
      for (const hand of s.hands) expect(hand).toHaveLength(4)
      expect(getLegalMoves(s, 0)).toHaveLength(4)
    }
  })

  it('is made (+10) when the declarer\'s team wins all 4 tricks, counting teammates\' tricks', () => {
    let s = chooseTrump(callHalfCourt(biddingWith(TEAM_A_SWEEP), 0), 0, 'none')
    s = playTrick(s, { 0: 'AS', 1: '3S', 2: '4S', 3: '5S', 4: '6S', 5: '7S' }) // seat 0 wins
    expect(s.currentTurn).toBe(0)
    s = playTrick(s, { 0: '3H', 1: '4H', 2: 'AH', 3: '5H', 4: '6H', 5: '7H' }) // seat 2 (teammate) wins
    expect(s.currentTurn).toBe(2)
    s = playTrick(s, { 2: '3D', 3: '4D', 4: 'AD', 5: '5D', 0: '6D', 1: '7D' }) // seat 4 (teammate) wins
    expect(s.phase).toBe('halfCourtPlay')
    expect(s.tricks.map((t) => t.winner)).toEqual([0, 2, 4])

    // Score the last trick through the room so team totals are checked too.
    let room = roomAt(s)
    for (const [seat, card] of [[4, '3C'], [5, '4C'], [0, 'AC'], [1, '5C'], [2, '6C'], [3, '7C']] as const) {
      room = applyGameAction(room, `p${seat}`, { type: 'play', card })
    }
    const g = room.game!
    expect(g.phase).toBe('roundOver')
    expect(g.result).toMatchObject({ contractType: 'halfCourt', declarer: 0, team: 'A', made: true, points: 10 })
    expect(g.tricksWon).toEqual({ A: 4, B: 0 })
    expect(room.scores).toEqual({ A: 10, B: 0 })
    expect(room.history[0]).toMatchObject({ contractType: 'halfCourt', trump: 'none', made: true, points: 10 })
  })

  it('fails (-20) as soon as the opposing team wins a trick, with no second deal', () => {
    let room = roomAt(chooseTrump(callHalfCourt(biddingWith(TEAM_B_STEALS), 0), 0, 'none'))
    for (const [seat, card] of [[0, '3S'], [1, 'AS'], [2, '4S'], [3, '5S'], [4, '6S'], [5, '7S']] as const) {
      room = applyGameAction(room, `p${seat}`, { type: 'play', card })
    }
    const g = room.game!
    expect(g.phase).toBe('roundOver')
    expect(g.tricks).toHaveLength(1)
    expect(g.result).toMatchObject({ contractType: 'halfCourt', team: 'A', made: false, points: -20 })
    expect(room.scores).toEqual({ A: -20, B: 0 })
    for (const hand of g.hands) expect(hand).toHaveLength(3) // never got the other 4 cards
  })

  it('uses trump to decide tricks when one was chosen', () => {
    // Seat 0 calls half court with Hearts; seat 3 has no Spades and trumps in.
    const hands = TEAM_A_SWEEP.map((h) => h.slice())
    hands[3] = ['8H', '5H', '4D', '7C'] // void in spades
    let s = chooseTrump(callHalfCourt(biddingWith(hands), 0), 0, 'H')
    s = playTrick(s, { 0: 'AS', 1: '3S', 2: '4S', 3: '8H', 4: '6S', 5: '7S' })
    expect(s.tricks[0].winner).toBe(3)
    expect(s.phase).toBe('roundOver')
    expect(s.result!.made).toBe(false)
  })
})
