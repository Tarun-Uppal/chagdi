import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, type Room, SUITS, applyGameAction, callFullCourt, chooseTrump, createDeck, dealInitial,
  dealRest, declineFullCourt, getLegalMoves, pass, placeBid, playCard, rankValue, startRound,
} from '../index.ts'
import { seeded, setHands, startedRoom } from './helpers.ts'

// Dealer is seat 5. Seat 1 (Team B) wins the bidding with 6 and picks Hearts.
function afterSecondDeal(): GameState {
  let s = dealInitial(startRound(1, 5, seeded(8)))
  s = pass(s, 0)
  s = placeBid(s, 1, 6)
  for (let i = 0; i < 4; i++) s = pass(s, s.currentTurn!)
  s = chooseTrump(s, 1, 'H')
  return dealRest(s)
}

/** Seat 0 holds the Ace and King of every suit; everyone else shares the rest. */
function seatZeroHoldsTopCards(): Card[][] {
  const top = createDeck().filter((c) => rankValue(c) >= 11)
  const rest = createDeck().filter((c) => rankValue(c) < 11)
  const hands: Card[][] = [top, [], [], [], [], []]
  rest.forEach((c, i) => hands[1 + (i % 5)].push(c))
  return hands
}

function roomAt(game: GameState): Room {
  return { ...startedRoom(), game } // seat i is player p{i}
}

function playOutRound(room: Room): Room {
  while (room.game!.phase === 'playing') {
    const g = room.game!
    const seat = g.currentTurn!
    room = applyGameAction(room, `p${seat}`, { type: 'play', card: getLegalMoves(g, seat)[0] })
  }
  return room
}

describe('full court call', () => {
  it('blocks play until all 6 players say "No full court"', () => {
    let s = afterSecondDeal()
    expect(s.phase).toBe('fullCourtCall')
    expect(getLegalMoves(s, 0)).toEqual([])
    expect(() => playCard(s, 0, s.hands[0][0])).toThrow()
    for (const seat of [3, 0, 5, 1, 2]) s = declineFullCourt(s, seat)
    expect(s.phase).toBe('fullCourtCall')
    expect(s.fullCourtDeclines).toEqual([3, 0, 5, 1, 2])
    expect(() => playCard(s, 0, s.hands[0][0])).toThrow()
    expect(() => declineFullCourt(s, 3)).toThrow('already answered')
    s = declineFullCourt(s, 4)
    expect(s.phase).toBe('playing')
    expect(s.currentTurn).toBe(0) // dealer's left leads a normal hand
    expect(s.contract).toMatchObject({ type: 'bid', declarer: 1, bid: 6 })
  })

  it('the first call wins and every later call is rejected', () => {
    let s = afterSecondDeal()
    s = declineFullCourt(s, 0)
    s = callFullCourt(s, 3)
    expect(s.phase).toBe('fullCourtTrump')
    expect(s.contract).toMatchObject({ type: 'fullCourt', declarer: 3, team: 'B' })
    expect(() => callFullCourt(s, 4)).toThrow('already been called')
    expect(() => callFullCourt(s, 3)).toThrow('already been called')
    expect(() => declineFullCourt(s, 2)).toThrow()
    const playing = chooseTrump(s, 3, 'H')
    expect(() => callFullCourt(playing, 4)).toThrow('already been called')
  })

  it('a player who said "No full court" cannot then call it', () => {
    const s = declineFullCourt(afterSecondDeal(), 2)
    expect(() => callFullCourt(s, 2)).toThrow()
  })

  it('lets the declarer keep trump, change it, or choose no trump — and the declarer leads', () => {
    const s = callFullCourt(afterSecondDeal(), 4)
    expect(() => chooseTrump(s, 1, 'S')).toThrow('Only the declarer')
    for (const trump of ['H', 'S', 'none'] as const) {
      const t = chooseTrump(s, 4, trump)
      expect(t.trump).toBe(trump)
      expect(t.phase).toBe('playing')
      expect(t.currentTurn).toBe(4)
      expect(getLegalMoves(t, 4)).toHaveLength(8)
    }
  })

  it('is made (+20) when the declarer\'s team wins all 8; the original bid is not scored', () => {
    let s = setHands(afterSecondDeal(), seatZeroHoldsTopCards())
    s = callFullCourt(s, 0)
    s = chooseTrump(s, 0, 'none')
    const room = playOutRound(roomAt(s))
    const g = room.game!
    expect(g.tricks).toHaveLength(8)
    expect(g.tricks.every((t) => t.winner === 0)).toBe(true)
    expect(g.result).toMatchObject({ contractType: 'fullCourt', declarer: 0, team: 'A', bid: null, replacedBid: 6, made: true, points: 20 })
    expect(room.scores).toEqual({ A: 20, B: 0 }) // Team B's bid of 6 is gone
    expect(room.history).toHaveLength(1)
    expect(room.history[0]).toMatchObject({ contractType: 'fullCourt', bid: null, points: 20 })
  })

  it('fails (-40) on the first trick lost', () => {
    let s = setHands(afterSecondDeal(), seatZeroHoldsTopCards())
    s = callFullCourt(s, 1) // Team B calls, but seat 0 (Team A) holds every Ace
    s = chooseTrump(s, 1, 'none')
    const room = playOutRound(roomAt(s))
    const g = room.game!
    expect(g.phase).toBe('roundOver')
    expect(g.tricks).toHaveLength(1)
    expect(g.tricks[0].winner).toBe(0)
    expect(g.result).toMatchObject({ contractType: 'fullCourt', team: 'B', made: false, points: -40 })
    expect(room.scores).toEqual({ A: 0, B: -40 })
  })

  it('works with a trump suit too', () => {
    let s = setHands(afterSecondDeal(), seatZeroHoldsTopCards())
    s = chooseTrump(callFullCourt(s, 0), 0, SUITS[0])
    const room = playOutRound(roomAt(s))
    expect(room.game!.result).toMatchObject({ trump: 'S', made: true, points: 20 })
  })
})
