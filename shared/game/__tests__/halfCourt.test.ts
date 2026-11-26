import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, type Room, applyGameAction, buildRoomView, callFullCourt, callHalfCourt, chooseTrump,
  dealInitial, dealRest, getLegalMoves, pass, placeBid, playCard, playingSeats, sittingOut, startRound,
} from '../index.ts'
import { seeded, setHands, startedRoom } from './helpers.ts'

// Dealer is seat 5, so seat 0 (Team A) bids first and calls half court.
// Seat 0 plays alone for Team A; teammates 2 and 4 sit out; opponents are 1, 3 and 5.
// Seat 0 holds the four Aces; every opponent holds one low card of each suit.
const DECLARER_SWEEPS: Card[][] = [
  ['AS', 'AH', 'AD', 'AC'], // seat 0 (A, declarer)
  ['3S', '4H', '7D', '5C'], // seat 1 (B)
  ['KS', 'KH', 'KD', 'KC'], // seat 2 (A, sits out: its Kings never reach the table)
  ['5S', '5H', '4D', '7C'], // seat 3 (B)
  ['QS', 'QH', 'QD', 'QC'], // seat 4 (A, sits out)
  ['7S', '7H', '5D', '4C'], // seat 5 (B)
]
// Same, but seat 0 swaps the Ace of Spades for the 3 of Diamonds, which seat 5's 5 of Diamonds beats.
const OPPONENT_STEALS: Card[][] = DECLARER_SWEEPS.map((h) => h.slice())
OPPONENT_STEALS[0][0] = '3D'
OPPONENT_STEALS[1][2] = '6S' // seat 1 has no Diamonds

function biddingWith(hands: Card[][], dealer = 5, players: 4 | 6 = 6): GameState {
  return setHands(dealInitial(startRound(1, dealer, seeded(3), players)), hands)
}

function halfCourtBy(seat: number, hands: Card[][], trump: 'S' | 'H' | 'none' = 'none'): GameState {
  return chooseTrump(callHalfCourt(biddingWith(hands), seat), seat, trump)
}

/** Plays one trick; bySeat gives the card each seat plays. Returns the seats in the order they played. */
function playTrick(s: GameState, bySeat: Record<number, Card>): { s: GameState; order: number[] } {
  const order: number[] = []
  const size = playingSeats(s).length
  for (let i = 0; i < size; i++) {
    order.push(s.currentTurn!)
    s = playCard(s, s.currentTurn!, bySeat[s.currentTurn!])
  }
  return { s, order }
}

function roomAt(game: GameState): Room {
  return { ...startedRoom(), game } // seat i is player p{i}
}

describe('half court', () => {
  it('outranks a number bid and ends bidding immediately', () => {
    let s = biddingWith(DECLARER_SWEEPS)
    s = placeBid(s, 0, 8)
    s = callHalfCourt(s, 1)
    expect(s.phase).toBe('halfCourtTrump')
    expect(s.contract).toEqual({ type: 'halfCourt', declarer: 1, team: 'B', bid: null, forced: false })
    expect(() => pass(s, 2)).toThrow()
    expect(() => placeBid(s, 2, 8)).toThrow()
  })

  it('allows a trump suit or no trump; the declarer leads with the first-deal cards', () => {
    for (const trump of ['S', 'none'] as const) {
      let s = callHalfCourt(biddingWith(DECLARER_SWEEPS), 0)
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

  it('the declarer plays alone: teammates sit out and turn order skips them', () => {
    const s = halfCourtBy(0, DECLARER_SWEEPS)
    expect(playingSeats(s)).toEqual([0, 1, 3, 5])
    expect(sittingOut(s)).toEqual([2, 4])
    const { s: after, order } = playTrick(s, { 0: 'AS', 1: '3S', 3: '5S', 5: '7S' })
    expect(order).toEqual([0, 1, 3, 5]) // clockwise, skipping seats 2 and 4
    expect(after.tricks[0].plays).toHaveLength(4)
    expect(after.tricks[0].winner).toBe(0)
    expect(after.currentTurn).toBe(0) // the winner leads the next trick
  })

  it('rejects any card from a sitting-out teammate', () => {
    let s = halfCourtBy(0, DECLARER_SWEEPS)
    expect(() => playCard(s, 2, 'KS')).toThrow('playing this half court alone')
    s = playCard(s, 0, 'AS')
    expect(s.currentTurn).toBe(1)
    expect(getLegalMoves(s, 2)).toEqual([])
    s = playCard(s, 1, '3S')
    expect(s.currentTurn).toBe(3)
    expect(() => playCard(s, 4, 'QS')).toThrow('playing this half court alone')

    // The server rejects it the same way.
    const room = roomAt(halfCourtBy(0, DECLARER_SWEEPS))
    expect(() => applyGameAction(room, 'p2', { type: 'play', card: 'KS' })).toThrow('playing this half court alone')
    expect(() => applyGameAction(room, 'p4', { type: 'play', card: 'QS' })).toThrow('playing this half court alone')
  })

  it('tells every client who sits out', () => {
    const room = roomAt(halfCourtBy(0, DECLARER_SWEEPS))
    for (const p of room.players) expect(buildRoomView(room, p.id, 0).game!.sittingOut).toEqual([2, 4])
    expect(buildRoomView(roomAt(biddingWith(DECLARER_SWEEPS)), 'p0', 0).game!.sittingOut).toEqual([])
  })

  it('is made (+10) when the declarer personally wins all 4 tricks', () => {
    let s = halfCourtBy(0, DECLARER_SWEEPS)
    s = playTrick(s, { 0: 'AS', 1: '3S', 3: '5S', 5: '7S' }).s
    s = playTrick(s, { 0: 'AH', 1: '4H', 3: '5H', 5: '7H' }).s
    s = playTrick(s, { 0: 'AD', 1: '7D', 3: '4D', 5: '5D' }).s
    expect(s.phase).toBe('halfCourtPlay')

    // Score the last trick through the room so team totals are checked too.
    let room = roomAt(s)
    for (const [seat, card] of [[0, 'AC'], [1, '5C'], [3, '7C'], [5, '4C']] as const) {
      room = applyGameAction(room, `p${seat}`, { type: 'play', card })
    }
    const g = room.game!
    expect(g.phase).toBe('roundOver')
    expect(g.tricks).toHaveLength(4)
    expect(g.tricks.every((t) => t.winner === 0 && t.plays.length === 4)).toBe(true)
    expect(g.result).toMatchObject({ contractType: 'halfCourt', declarer: 0, team: 'A', made: true, points: 10 })
    expect(g.tricksWon).toEqual({ A: 4, B: 0 })
    expect(room.scores).toEqual({ A: 10, B: 0 })
    // The teammates never played: they still hold their four cards.
    expect(g.hands[2]).toHaveLength(4)
    expect(g.hands[4]).toHaveLength(4)
  })

  it('fails (-20) as soon as an opponent wins a trick, with no second deal', () => {
    let room = roomAt(halfCourtBy(0, OPPONENT_STEALS))
    for (const [seat, card] of [[0, 'AH'], [1, '4H'], [3, '5H'], [5, '7H']] as const) {
      room = applyGameAction(room, `p${seat}`, { type: 'play', card })
    }
    expect(room.game!.phase).toBe('halfCourtPlay') // seat 0 won the first trick
    for (const [seat, card] of [[0, '3D'], [1, '6S'], [3, '4D'], [5, '5D']] as const) {
      room = applyGameAction(room, `p${seat}`, { type: 'play', card })
    }
    const g = room.game!
    expect(g.tricks[1].winner).toBe(5) // 5 of Diamonds beats the declarer's 3
    expect(g.phase).toBe('roundOver')
    expect(g.tricks).toHaveLength(2)
    expect(g.result).toMatchObject({ contractType: 'halfCourt', team: 'A', made: false, points: -20 })
    expect(room.scores).toEqual({ A: -20, B: 0 })
  })

  it('uses trump to decide tricks when one was chosen', () => {
    // Seat 0 calls half court with Hearts; seat 3 has no Spades and trumps in.
    const hands = DECLARER_SWEEPS.map((h) => h.slice())
    hands[3] = ['8H', '5H', '4D', '7C'] // void in spades
    const { s } = playTrick(halfCourtBy(0, hands, 'H'), { 0: 'AS', 1: '3S', 3: '8H', 5: '7S' })
    expect(s.tricks[0].winner).toBe(3)
    expect(s.phase).toBe('roundOver')
    expect(s.result!.made).toBe(false)
  })

  it('works for a Team B declarer too', () => {
    // Seat 3 declares; teammates 1 and 5 sit out; seats 0, 2, 4 play.
    let s = chooseTrump(callHalfCourt(pass(pass(pass(biddingWith(DECLARER_SWEEPS), 0), 1), 2), 3), 3, 'none')
    expect(playingSeats(s)).toEqual([0, 2, 3, 4])
    expect(s.currentTurn).toBe(3)
    s = playCard(s, 3, '5S')
    expect(s.currentTurn).toBe(4)
    s = playCard(s, 4, 'QS')
    expect(s.currentTurn).toBe(0) // skips seat 5
  })
})

describe('half court with 4 players', () => {
  // Dealer 3, seat 0 declares; seat 2 sits out; seats 1 and 3 play: 3 cards a trick.
  const HANDS: Card[][] = [
    ['AS', 'AH', 'AD', 'AC', 'KS', 'KH'],
    ['3S', '4H', '7D', '5C', '4S', '5H'],
    ['QS', 'QH', 'QD', 'QC', 'JS', 'JH'],
    ['5S', '6H', '4D', '7C', '6S', '7H'],
  ]

  it('each trick is the declarer plus both opponents', () => {
    let s = chooseTrump(callHalfCourt(biddingWith(HANDS, 3, 4), 0), 0, 'none')
    expect(sittingOut(s)).toEqual([2])
    const { s: after, order } = playTrick(s, { 0: 'AS', 1: '3S', 3: '5S' })
    expect(order).toEqual([0, 1, 3])
    expect(after.tricks[0].plays).toHaveLength(3)
    expect(() => playCard(after, 2, 'QS')).toThrow('alone')
    s = after
    for (const [lead, b, d] of [['AH', '4H', '6H'], ['AD', '7D', '4D'], ['AC', '5C', '7C'], ['KS', '4S', '6S'], ['KH', '5H', '7H']]) {
      s = playTrick(s, { 0: lead, 1: b, 3: d }).s
    }
    expect(s.tricks).toHaveLength(6)
    expect(s.result).toMatchObject({ made: true, points: 10 })
    expect(s.hands[2]).toHaveLength(6)
  })
})

describe('full court is not affected', () => {
  it('the whole team still plays: 6 cards a trick', () => {
    let s = dealInitial(startRound(1, 5, seeded(8)))
    s = pass(s, 0)
    s = placeBid(s, 1, 6)
    for (let i = 0; i < 4; i++) s = pass(s, s.currentTurn!)
    s = dealRest(chooseTrump(s, 1, 'H'))
    s = chooseTrump(callFullCourt(s, 2), 2, 'none')
    expect(playingSeats(s)).toEqual([0, 1, 2, 3, 4, 5])
    expect(sittingOut(s)).toEqual([])
    const order: number[] = []
    for (let i = 0; i < 6; i++) {
      order.push(s.currentTurn!)
      s = playCard(s, s.currentTurn!, getLegalMoves(s, s.currentTurn!)[0])
    }
    expect(order).toEqual([2, 3, 4, 5, 0, 1])
    expect(s.tricks[0].plays).toHaveLength(6)
  })
})
