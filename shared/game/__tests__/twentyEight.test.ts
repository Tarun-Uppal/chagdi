import { describe, expect, it } from 'vitest'
import {
  type Card, GameError, type GameState, RULES, type Room, SUITS, TWENTY_EIGHT, applyGameAction, buildRoomView,
  callFullCourt, callHalfCourt, canDeclareKQ, canRevealTrump, cardPoints, chooseTrump, createDeck28, createRoom,
  dealInitial, dealRest, declareKQ, declineFullCourt, getLegalMoves, keepTrump, pass, placeBid, playCard, playingSeats,
  rankValue28, resolveTrick, revealTrump, runDueSteps, scoreRound, sittingOut, startRound, suitOf, validBidAmounts,
} from '../index.ts'
import { player, playRounds, seeded, started28 } from './helpers.ts'

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof GameError) return e.code
    throw e
  }
  return undefined
}

/** Dealer is seat 3, so seat 0 bids and leads first. Team A: seats 0, 2. Team B: seats 1, 3. */
const fresh = (dealer = 3) => dealInitial(startRound(1, dealer, seeded(5), 4, 'twentyEight'))

/**
 * Eight cards per seat: the first four are the first deal, the rest arrive in the second deal.
 * Seat 1 has no hearts; the spade K-Q sits with seat 2.
 */
const HANDS: Card[][] = [
  ['JS', '7H', '8H', 'QD', '9S', 'AS', '7C', '8C'],
  ['7S', '8S', 'JD', '9D', 'AD', 'TD', 'JC', '9C'],
  ['JH', '9H', 'AH', 'KD', 'QS', 'KS', 'AC', 'TC'],
  ['TH', 'KH', 'QH', '8D', 'TS', '7D', 'KC', 'QC'],
]

/** Rigs a fresh round so the two deals produce HANDS. */
function rigged(hands: Card[][] = HANDS): GameState {
  const s = fresh(3)
  return {
    ...s,
    hands: hands.map((h) => h.slice(0, 4)),
    deck: [0, 1, 2, 3].flatMap((seat) => hands[seat].slice(4)),
  }
}

/** Seat 0 bids `bid`, the others pass, seat 0 hides the Jack of Spades, everything is dealt. */
function afterSecondDeal(bid = 16, trump: 'S' | 'none' = 'S'): GameState {
  let s = placeBid(rigged(), 0, bid)
  for (let i = 0; i < 3; i++) s = pass(s, s.currentTurn!)
  s = trump === 'S' ? chooseTrump(s, 0, 'S', 'JS') : chooseTrump(s, 0, 'none')
  return dealRest(s)
}

function playing(bid = 16, trump: 'S' | 'none' = 'S'): GameState {
  let s = afterSecondDeal(bid, trump)
  for (const seat of [0, 1, 2, 3]) s = declineFullCourt(s, seat)
  return s
}

const roomAt = (game: GameState): Room => ({ ...started28(), game })

describe('28: deck, ranking and card points', () => {
  it('uses 32 cards, 7 to Ace, worth 28 points in all', () => {
    const deck = createDeck28()
    expect(deck).toHaveLength(32)
    expect(new Set(deck).size).toBe(32)
    expect(deck.some((c) => '23456'.includes(c[0]))).toBe(false)
    expect(deck.reduce((n, c) => n + cardPoints(c), 0)).toBe(28)
    expect([cardPoints('JS'), cardPoints('9S'), cardPoints('AS'), cardPoints('TS'), cardPoints('KS'), cardPoints('7S')])
      .toEqual([3, 2, 1, 1, 0, 0])
  })

  it('ranks J > 9 > A > 10 > K > Q > 8 > 7', () => {
    const order = ['JH', '9H', 'AH', 'TH', 'KH', 'QH', '8H', '7H']
    for (let i = 0; i < order.length - 1; i++) expect(rankValue28(order[i])).toBeGreaterThan(rankValue28(order[i + 1]))
    expect(resolveTrick([{ seat: 0, card: 'AH' }, { seat: 1, card: '9H' }], 'none', rankValue28)).toBe(1)
  })

  it('is a 4-player game: a 28 room always holds 4', () => {
    const room = createRoom('ABCDE', player(0), 0, 6, 'twentyEight')
    expect(room.playerCount).toBe(4)
    expect(room.variant).toBe('twentyEight')
    expect(started28().game!.deck).toHaveLength(32)
  })
})

describe('28: dealing and bidding', () => {
  it('deals 4 cards each, then 4 more after bidding', () => {
    const s = fresh()
    for (const hand of s.hands) expect(hand).toHaveLength(4)
    expect(s.deck).toHaveLength(16)
    const dealt = afterSecondDeal()
    expect(dealt.hands.map((h) => h.length)).toEqual([7, 8, 8, 8]) // seat 0's Jack of Spades is face down
    expect(dealt.deck).toHaveLength(0)
  })

  it('bids run from 16 to 28, starting left of the dealer', () => {
    const s = fresh(3)
    expect(s.currentTurn).toBe(0)
    expect(validBidAmounts(s)).toEqual(Array.from({ length: 13 }, (_, i) => 16 + i))
    expect(() => placeBid(s, 0, 15)).toThrow('between 16 and 28')
    expect(() => placeBid(s, 0, 29)).toThrow('between 16 and 28')
  })

  it('keeps going round until the three players after the highest bid have passed', () => {
    let s = fresh(3)
    s = placeBid(s, 0, 16)
    s = pass(s, 1)
    s = placeBid(s, 2, 17)
    s = pass(s, 3)
    s = pass(s, 0)
    expect(s.phase).toBe('bidding')
    s = placeBid(s, 1, 18) // seat 1 passed earlier and may bid again
    s = pass(s, 2)
    s = pass(s, 3)
    expect(s.phase).toBe('bidding')
    s = pass(s, 0)
    expect(s.phase).toBe('chooseTrump')
    expect(s.contract).toEqual({ type: 'bid', declarer: 1, team: 'B', bid: 18, forced: false })
    expect(s.target).toBe(18)
  })

  it('makes the dealer bid 16 when the other three pass, and that ends the bidding', () => {
    let s = fresh(3)
    for (let i = 0; i < 3; i++) s = pass(s, s.currentTurn!)
    expect(validBidAmounts(s)).toEqual([16])
    expect(() => pass(s, 3)).toThrow('must bid 16')
    expect(() => placeBid(s, 3, 17)).toThrow('must bid 16')
    s = placeBid(s, 3, 16)
    expect(s.phase).toBe('chooseTrump')
    expect(s.contract).toMatchObject({ declarer: 3, bid: 16, forced: true })
  })
})

describe('28: hidden trump', () => {
  it('the bidder places a card of the trump suit face down; it leaves their hand', () => {
    let s = placeBid(rigged(), 0, 16)
    for (let i = 0; i < 3; i++) s = pass(s, s.currentTurn!)
    expect(() => chooseTrump(s, 0, 'S')).toThrow('Pick a card')
    expect(() => chooseTrump(s, 0, 'S', '7H')).toThrow('of the trump suit')
    expect(() => chooseTrump(s, 0, 'S', '9S')).toThrow('Pick a card') // not dealt yet
    expect(() => chooseTrump(s, 1, 'S', '7S')).toThrow('Only the declarer')
    s = chooseTrump(s, 0, 'S', 'JS')
    expect(s.hiddenTrump).toEqual({ trump: 'S', card: 'JS', owner: 0 })
    expect(s.hands[0]).not.toContain('JS')
    expect(s.trump).toBeNull()
    expect(s.phase).toBe('dealing2')
  })

  it('the bidder may choose no trump for a normal bid', () => {
    const s = afterSecondDeal(16, 'none')
    expect(s.hiddenTrump).toEqual({ trump: 'none', card: null, owner: 0 })
    expect(s.hands[0]).toHaveLength(8)
  })

  it('stays hidden from everyone but the bidder', () => {
    const room = roomAt(playing())
    for (const p of room.players) {
      const view = buildRoomView(room, p.id, 0).game!
      expect(view.trump).toBeNull()
      expect(view.twentyEight!.trumpHidden).toBe(true)
      expect(view.twentyEight!.hiddenTrumpOwner).toBe(0)
      if (p.seat === 0) {
        expect(view.twentyEight!.myHiddenTrump).toEqual({ trump: 'S', card: 'JS', owner: 0 })
      } else {
        expect(view.twentyEight!.myHiddenTrump).toBeNull()
        expect(JSON.stringify(buildRoomView(room, p.id, 0))).not.toContain('"JS"')
      }
    }
  })
})

describe('28: asking for trump', () => {
  // Seat 0 leads the 7 of Hearts; seat 1 has no hearts.
  const led = () => playCard(playing(), 0, '7H')

  it('only a player who cannot follow suit may ask, on their turn', () => {
    expect(canRevealTrump(playing(), 0)).toBe(false) // leading
    const s = led()
    expect(canRevealTrump(s, 1)).toBe(true)
    expect(canRevealTrump(s, 2)).toBe(false) // not their turn
    expect(() => revealTrump(s, 2)).toThrow("not your turn")
    const s2 = playCard(s, 1, 'JD')
    expect(canRevealTrump(s2, 2)).toBe(false) // seat 2 has hearts
    expect(() => revealTrump(s2, 2)).toThrow('cannot follow')
  })

  it('reveals trump to all, returns the face-down card, and the asker must then trump', () => {
    const s = revealTrump(led(), 1)
    expect(s.trump).toBe('S')
    expect(s.trumpRevealed).toBe(true)
    expect(s.hands[0]).toContain('JS')
    expect(getLegalMoves(s, 1)).toEqual(['7S', '8S'])
    expect(() => playCard(s, 1, 'JD')).toThrow()
    expect(s.events.at(-1)).toMatchObject({ type: 'trumpReveal', seat: 1, trump: 'S', card: 'JS', asked: true })
    expect(() => revealTrump(s, 1)).toThrow('already been revealed')
    for (const p of roomAt(s).players) expect(buildRoomView(roomAt(s), p.id, 0).game!.trump).toBe('S')
  })

  it('a trump played after asking wins the trick', () => {
    let s = revealTrump(led(), 1)
    s = playCard(s, 1, '7S')
    s = playCard(s, 2, 'JH')
    s = playCard(s, 3, 'TH')
    expect(s.tricks[0].winner).toBe(1)
    expect(s.cardPoints).toEqual({ A: 0, B: 4 }) // J of Hearts 3 + 10 of Hearts 1
  })

  it('a trump-suit card played before the reveal does not count as a trump', () => {
    let s = playCard(led(), 1, '7S') // seat 1 discards a spade without asking
    expect(s.trick[1]).toEqual({ seat: 1, card: '7S', beforeReveal: true })
    s = playCard(s, 2, 'JH')
    s = playCard(s, 3, 'TH')
    expect(s.tricks[0].winner).toBe(2)
    expect(s.cardPoints).toEqual({ A: 4, B: 0 })
  })

  it('the bidder plays the face-down card automatically when it is all they have left', () => {
    let room = roomAt(playing())
    while (room.game!.phase === 'playing') {
      const g = room.game!
      const seat = g.currentTurn!
      room = applyGameAction(room, `p${seat}`, { type: 'play', card: getLegalMoves(g, seat)[0] })
    }
    const g = room.game!
    expect(g.tricks).toHaveLength(8)
    expect(g.tricks.flatMap((t) => t.plays.map((p) => p.card))).toContain('JS')
    expect(g.events.find((e) => e.type === 'trumpReveal')).toMatchObject({ seat: 0, card: 'JS', asked: false })
    expect(g.cardPoints.A + g.cardPoints.B).toBe(28)
  })
})

describe('28: no trump uses a temporary trump each trick', () => {
  // A hand where everyone can show the example: seat 0 leads the 9 of Hearts.
  const NT: Card[][] = [
    ['9H', '7S', 'QD', '8C', 'JC', 'TC', 'KC', 'QC'],
    ['JS', '9S', 'AS', 'TS', 'KS', 'QS', '8S', 'JD'], // no hearts
    ['AH', 'KH', '7D', '9D', 'AD', 'TD', 'KD', '8D'],
    ['7H', 'JH', '8H', 'TH', 'QH', '7C', '9C', 'AC'],
  ]

  function ntPlaying(): GameState {
    return { ...playing(16, 'none'), hands: NT.map((h) => h.slice()), trump: 'none', trumpRevealed: true }
  }

  it('the first card of the trick sets the temporary trump; no other suit can beat it', () => {
    let s = ntPlaying()
    expect(buildRoomView(roomAt(s), 'p1', 0).game!.temporaryTrump).toBeNull()
    s = playCard(s, 0, '9H')
    expect(buildRoomView(roomAt(s), 'p1', 0).game!.temporaryTrump).toBe('H')
    s = playCard(s, 1, 'JS') // the highest card in the deck, but not of the temporary trump
    s = playCard(s, 2, 'AH')
    s = playCard(s, 3, '7H')
    expect(s.tricks[0].winner).toBe(0) // 9 beats A and 7 in 28
    expect(s.currentTurn).toBe(0) // the winner leads next
  })

  it('resets every trick: the next lead sets a new temporary trump', () => {
    let s = ntPlaying()
    for (const [seat, card] of [[0, '9H'], [1, 'JS'], [2, 'AH'], [3, '7H']] as const) s = playCard(s, seat, card)
    // Trick 2: seat 0 leads clubs. Hearts (last trick's suit) and spades no longer matter.
    s = playCard(s, 0, '8C')
    expect(buildRoomView(roomAt(s), 'p2', 0).game!.temporaryTrump).toBe('C')
    s = playCard(s, 1, '9S')
    s = playCard(s, 2, '7D')
    s = playCard(s, 3, '7C')
    expect(s.tricks[1].winner).toBe(0) // 8 of Clubs beats 7 of Clubs; 9 of Spades can't win
    // Trick 3: a new lead in spades; clubs can't win now.
    s = playCard(s, 0, '7S')
    s = playCard(s, 1, 'AS')
    s = playCard(s, 2, 'KD')
    s = playCard(s, 3, 'AC')
    expect(s.tricks[2].winner).toBe(1)
  })

  it('still requires following suit', () => {
    const s = playCard(ntPlaying(), 0, '9H')
    expect(getLegalMoves(playCard(s, 1, 'JS'), 2)).toEqual(['AH', 'KH'])
  })
})

describe('28: half court', () => {
  // Seat 1 (Team B) calls half court; seat 3, its teammate, sits out. Seat 1 holds the four Jacks.
  const HALF: Card[][] = [
    ['7H', '7D', '7C', '7S', 'QH', 'QD', 'QC', 'QS'],
    ['JH', 'JD', 'JC', 'JS', 'KH', 'KD', 'KC', 'KS'],
    ['8H', '8D', '8C', '8S', 'TH', 'TD', 'TC', 'TS'],
    ['9H', '9D', '9C', '9S', 'AH', 'AD', 'AC', 'AS'],
  ]

  function halfCourt(trump: 'S' | 'none' = 'S', hands = HALF): GameState {
    let s = callHalfCourt(pass(rigged(hands), 0), 1)
    s = trump === 'S' ? chooseTrump(s, 1, 'S', 'JS') : chooseTrump(s, 1, 'none')
    return s
  }

  it('turns the 4-player round into a 3-player round right after the call', () => {
    let s = pass(rigged(HALF), 0)
    expect(playingSeats(s)).toEqual([0, 1, 2, 3])
    s = callHalfCourt(s, 1)
    expect(s.phase).toBe('halfCourtTrump')
    expect(playingSeats(s)).toEqual([0, 1, 2])
    expect(sittingOut(s)).toEqual([3])
    // Bidding is over: nobody else can bid.
    expect(() => placeBid(s, 2, 20)).toThrow()
    expect(() => pass(s, 3)).toThrow()
    // Only the declarer sets trump.
    expect(() => chooseTrump(s, 3, 'none')).toThrow('Only the declarer')
  })

  it('the declarer picks a hidden trump from their own four cards, or no trump', () => {
    const s = halfCourt('S')
    expect(s.hiddenTrump).toEqual({ trump: 'S', card: 'JS', owner: 1 })
    expect(s.phase).toBe('halfCourtPlay')
    expect(s.currentTurn).toBe(1) // the declarer leads
    expect(halfCourt('none').hiddenTrump).toEqual({ trump: 'none', card: null, owner: 1 })
  })

  it('never deals the other 16 cards, and plays exactly 12 cards in 4 tricks of 3', () => {
    let room = roomAt(halfCourt('S'))
    expect(room.game!.deck).toHaveLength(16)
    while (room.game!.phase === 'halfCourtPlay') {
      const g = room.game!
      const seat = g.currentTurn!
      room = applyGameAction(room, `p${seat}`, { type: 'play', card: getLegalMoves(g, seat)[0] })
    }
    const g = room.game!
    expect(g.deck).toHaveLength(16)
    expect(g.tricks).toHaveLength(4)
    expect(g.tricks.every((t) => t.plays.length === 3)).toBe(true)
    expect(g.tricks.flatMap((t) => t.plays)).toHaveLength(12)
    expect(g.tricks.flatMap((t) => t.plays).some((p) => p.seat === 3)).toBe(false)
    expect(g.hands[3]).toHaveLength(4) // the teammate's cards are never played
    // The declarer had 3 cards in hand: the hidden Jack came back for the last trick.
    expect(g.events.find((e) => e.type === 'trumpReveal')).toMatchObject({ seat: 1, card: 'JS', asked: false })
    expect(g.result).toMatchObject({ contractType: 'halfCourt', team: 'B', made: true, points: 2 })
    expect(room.scores).toEqual({ A: 0, B: 2 })
  })

  it('the sitting-out teammate cannot make any move', () => {
    const room = roomAt(halfCourt('S'))
    expect(() => applyGameAction(room, 'p3', { type: 'play', card: '9H' })).toThrow('alone')
    expect(() => applyGameAction(room, 'p3', { type: 'revealTrump' })).toThrow()
    expect(() => applyGameAction(room, 'p3', { type: 'declareKQ' })).toThrow()
    expect(() => applyGameAction(room, 'p3', { type: 'chooseTrump', trump: 'none' })).toThrow()
    expect(buildRoomView(room, 'p0', 0).game!.sittingOut).toEqual([3])
  })

  it('fails (-2) as soon as an opponent wins a trick', () => {
    // Swap seat 1's Jack of Hearts with seat 0's 7: the declarer leads the 7 and seat 0 wins with the Jack.
    const hands = HALF.map((h) => h.slice())
    hands[0][0] = 'JH'
    hands[1][0] = '7H'
    let s = halfCourt('S', hands)
    s = playCard(s, 1, '7H')
    s = playCard(s, 2, '8H')
    s = playCard(s, 0, 'JH')
    expect(s.tricks[0].winner).toBe(0)
    expect(s.phase).toBe('roundOver')
    expect(s.tricks).toHaveLength(1)
    expect(s.result).toMatchObject({ contractType: 'halfCourt', team: 'B', made: false, points: -2, trump: 'S' })
    // The face-down trump is shown once the round is over.
    expect(s.trumpRevealed).toBe(true)
    const room = applyGameAction(roomAt(s), 'p0', { type: 'ready' })
    expect(room.game!.ready).toEqual([0])
  })
})

describe('28: full court', () => {
  it('can be called after the second deal; the target is always 28', () => {
    let s = afterSecondDeal(20)
    s = callFullCourt(s, 3)
    expect(s.phase).toBe('fullCourtTrump')
    expect(s.contract).toMatchObject({ type: 'fullCourt', declarer: 3, team: 'B', bid: 20 })
    expect(s.target).toBe(28)
    expect(playingSeats(s)).toEqual([0, 1, 2, 3]) // everyone plays
  })

  it('the declarer may keep the hidden trump, which stays hidden', () => {
    let s = callFullCourt(afterSecondDeal(), 3)
    expect(() => keepTrump(s, 1)).toThrow('Only the declarer')
    s = keepTrump(s, 3)
    expect(s.hiddenTrump).toEqual({ trump: 'S', card: 'JS', owner: 0 })
    expect(s.trump).toBeNull()
    expect(s.phase).toBe('playing')
    expect(s.currentTurn).toBe(3) // the declarer leads
  })

  it('the declarer may change to another suit or no trump, also hidden', () => {
    const called = callFullCourt(afterSecondDeal(), 3)
    const changed = chooseTrump(called, 3, 'D', '8D')
    expect(changed.hiddenTrump).toEqual({ trump: 'D', card: '8D', owner: 3 })
    expect(changed.hands[0]).toContain('JS') // the old face-down card goes back
    expect(changed.hands[3]).not.toContain('8D')
    expect(changed.trump).toBeNull()
    const room = roomAt(changed)
    expect(JSON.stringify(buildRoomView(room, 'p1', 0))).not.toContain('"8D"')
    expect(buildRoomView(room, 'p3', 0).game!.twentyEight!.myHiddenTrump).toEqual({ trump: 'D', card: '8D', owner: 3 })

    const none = chooseTrump(called, 3, 'none')
    expect(none.hiddenTrump).toEqual({ trump: 'none', card: null, owner: 3 })
  })

  it('trump can change only through a full court call', () => {
    const s = playing()
    expect(() => chooseTrump(s, 0, 'H', '7H')).toThrow('not allowed right now')
    expect(() => keepTrump(s, 0)).toThrow('not allowed right now')
    const noCall = playing()
    expect(noCall.hiddenTrump).toEqual({ trump: 'S', card: 'JS', owner: 0 })
  })

  it('scores +4 for all 28 points and -4 otherwise', () => {
    const base: GameState = { ...keepTrump(callFullCourt(afterSecondDeal(), 0), 0), tricks: Array.from({ length: 8 }, () => ({ plays: [], winner: 0 })) }
    expect(scoreRound({ ...base, cardPoints: { A: 28, B: 0 } })).toMatchObject({ made: true, points: 4, target: 28 })
    expect(scoreRound({ ...base, cardPoints: { A: 27, B: 1 } })).toMatchObject({ made: false, points: -4 })
  })

  it('fails as soon as the other team takes a point, but not on a pointless trick', () => {
    const game = (hands: Card[][]): GameState => ({
      ...keepTrump(callFullCourt(afterSecondDeal(), 0), 0), hands, trump: 'none', trumpRevealed: true,
    })
    // Team B wins a trick with no points in it: play goes on.
    let s = game([['7H', 'JS'], ['8H', '7S'], ['QD', '9S'], ['KD', '8S']])
    for (const [seat, card] of [[0, '7H'], [1, '8H'], [2, 'QD'], [3, 'KD']] as const) s = playCard(s, seat, card)
    expect(s.tricks[0].winner).toBe(1)
    expect(s.phase).toBe('playing')
    // Team B wins a trick with a point in it: the full court has failed.
    let t = game([['7H'], ['AH'], ['QD'], ['KD']])
    for (const [seat, card] of [[0, '7H'], [1, 'AH'], [2, 'QD'], [3, 'KD']] as const) t = playCard(t, seat, card)
    expect(t.phase).toBe('roundOver')
    expect(t.result).toMatchObject({ contractType: 'fullCourt', made: false, points: -4 })
  })
})

describe('28: K-Q declaration', () => {
  /** Trump Spades revealed; Team A (seat 0) bid `bid`; `kqSeat` holds K and Q of Spades. */
  function kqGame(bid: number, kqSeat: number, teamWon: boolean): GameState {
    const hands: Card[][] = [['7H', '8H'], ['7D', '8D'], ['7C', '8C'], ['9H', 'TH']]
    hands[kqSeat] = ['KS', 'QS']
    return {
      ...playing(bid),
      hands,
      trump: 'S',
      trumpRevealed: true,
      target: bid,
      tricks: teamWon ? [{ plays: [], winner: kqSeat }] : [{ plays: [], winner: (kqSeat + 1) % 4 }],
      tricksWon: { A: 1, B: 1 },
    }
  }

  it('the bidding team lowers its target by 4; the other team raises it by 4', () => {
    expect(declareKQ(kqGame(20, 2, true), 2).target).toBe(16)
    expect(declareKQ(kqGame(20, 1, true), 1).target).toBe(24)
  })

  it('keeps the target between 16 and 28', () => {
    expect(declareKQ(kqGame(18, 0, true), 0).target).toBe(16)
    expect(declareKQ(kqGame(26, 3, true), 3).target).toBe(28)
    expect(TWENTY_EIGHT.targetRange).toEqual({ min: 16, max: 28 })
  })

  it('shows both cards to everyone', () => {
    const s = declareKQ(kqGame(20, 2, true), 2)
    expect(s.kq).toEqual({ seat: 2, team: 'A', cards: ['KS', 'QS'] })
    expect(s.events.at(-1)).toMatchObject({ type: 'kq', seat: 2, cards: ['KS', 'QS'], target: 16 })
    expect(buildRoomView(roomAt(s), 'p1', 0).game!.twentyEight!.kq).toEqual(s.kq)
  })

  it('is allowed only once per round, for anyone', () => {
    const once = declareKQ(kqGame(20, 2, true), 2)
    expect(once.kqDeclared).toBe(true)
    expect(() => declareKQ(once, 2)).toThrow('already been declared')
    // Even another player (on either team) holding a K-Q can't declare after that.
    const other = { ...once, hands: [['KS', 'QS'], ['KS', 'QS'], [], []] as Card[][] }
    expect(canDeclareKQ(other, 0)).toBe(false)
    expect(() => declareKQ(other, 1)).toThrow('already been declared')
  })

  it('needs the trump revealed, both cards in hand, and a trick won by the team', () => {
    expect(canDeclareKQ({ ...kqGame(20, 2, true), trumpRevealed: false, trump: null }, 2)).toBe(false)
    expect(canDeclareKQ(kqGame(20, 2, false), 2)).toBe(false)
    expect(() => declareKQ(kqGame(20, 2, false), 2)).toThrow('won a trick')
    const onlyKing = kqGame(20, 2, true)
    onlyKing.hands[2] = ['KS', '7S']
    expect(canDeclareKQ(onlyKing, 2)).toBe(false)
    expect(canDeclareKQ(kqGame(20, 2, true), 2)).toBe(true)
  })

  it('is not available in full court (always 28) or half court', () => {
    const full = { ...kqGame(20, 2, true), contract: { type: 'fullCourt' as const, declarer: 0, team: 'A' as const, bid: 20, forced: false } }
    expect(canDeclareKQ(full, 2)).toBe(false)
    const half = { ...kqGame(20, 2, true), phase: 'halfCourtPlay' as const, contract: { type: 'halfCourt' as const, declarer: 0, team: 'A' as const, bid: null, forced: false } }
    expect(canDeclareKQ(half, 2)).toBe(false)
  })

  it('the adjusted target decides the result', () => {
    const s = { ...declareKQ(kqGame(20, 2, true), 2), cardPoints: { A: 17, B: 11 } }
    expect(scoreRound(s)).toMatchObject({ made: true, points: 1, target: 16, kq: { seat: 2, team: 'A' } })
    expect(scoreRound({ ...kqGame(20, 2, true), cardPoints: { A: 17, B: 11 } })).toMatchObject({ made: false, points: -1 })
  })
})

describe('28: scoring and whole games', () => {
  it('a normal bid scores +1 when the team reaches its target in points, -1 otherwise', () => {
    const s = playing(18)
    expect(scoreRound({ ...s, cardPoints: { A: 18, B: 10 } })).toMatchObject({ made: true, points: 1, target: 18, cardPoints: { A: 18, B: 10 } })
    expect(scoreRound({ ...s, cardPoints: { A: 17, B: 11 } })).toMatchObject({ made: false, points: -1 })
  })

  it('plays many random rounds with consistent points and scores', () => {
    let sawHalf = false, sawFull = false, sawKq = false, sawReveal = false
    const room = playRounds(started28(seeded(81)), 150, seeded(82), (before, after) => {
      if (after.history.length === before.history.length) return
      const rec = after.history.at(-1)!
      const g = after.game!.phase === 'roundOver' ? after.game! : before.game!
      const expected = { bid: 1, halfCourt: 2, fullCourt: 4 }[rec.contractType]
      expect(Math.abs(rec.points)).toBe(expected)
      if (rec.contractType === 'halfCourt') {
        sawHalf = true
        expect(g.deck).toHaveLength(16)
        expect(g.tricks.every((t) => t.plays.length === 3)).toBe(true)
      } else if (rec.contractType === 'fullCourt') {
        sawFull = true
        expect(rec.target).toBe(28)
      } else {
        expect(rec.cardPoints!.A + rec.cardPoints!.B).toBe(28)
        expect(rec.made).toBe(rec.cardPoints![rec.team] >= rec.target!)
        expect(rec.target).toBeGreaterThanOrEqual(16)
        expect(rec.target).toBeLessThanOrEqual(28)
      }
      if (rec.kq) sawKq = true
      if (g.events.some((e) => e.type === 'trumpReveal' && e.asked)) sawReveal = true
    })
    expect(room.history).toHaveLength(150)
    expect({ sawHalf, sawFull, sawKq, sawReveal }).toEqual({ sawHalf: true, sawFull: true, sawKq: true, sawReveal: true })
    room.history.forEach((h, i) => expect(h.dealer).toBe((room.history[0].dealer + i) % 4))
  })

  it('a timed-out trump choice places a random card face down; a full court declarer keeps it', () => {
    let room: Room = { ...started28(seeded(3)), settings: { turnTimerEnabled: true, turnTimeoutSeconds: 30 } }
    room = runDueSteps(runDueSteps(room, 0), RULES.timing.dealing1Ms)
    const t0 = RULES.timing.dealing1Ms
    // Three passes by timeout, then the forced dealer bids 16.
    let t = t0
    for (let i = 0; i < 4; i++) {
      t += 30_000
      room = runDueSteps(room, t)
    }
    const g = room.game!
    expect(g.contract).toMatchObject({ bid: 16, forced: true, declarer: g.dealer })
    expect(g.phase).toBe('chooseTrump')
    t += 30_000
    room = runDueSteps(room, t)
    const h = room.game!.hiddenTrump!
    expect(h.owner).toBe(g.dealer)
    expect(SUITS).toContain(h.trump)
    expect(suitOf(h.card!)).toBe(h.trump)
    expect(room.game!.hands[g.dealer]).not.toContain(h.card)
  })

  it('creates and starts 28 rooms through the room API, with Chagdi rooms unaffected', () => {
    const r = started28()
    expect(r.game!.variant).toBe('twentyEight')
    expect(r.game!.players).toBe(4)
    expect(errorCode(() => createRoom('ABCDE', player(0), 0, 6, 'poker' as 'chagdi'))).toBe('BAD_MODE')
    const chagdi = startRound(1, 0, seeded(1), 6)
    expect(chagdi.variant).toBe('chagdi')
    expect(chagdi.deck).toHaveLength(48)
  })
})

