import { describe, expect, it } from 'vitest'
import {
  type Card, GameError, type GameState, MODES, type Room, addPlayer, applyGameAction, assignSeats, callFullCourt,
  callHalfCourt, canStartGame, chooseBlindTrump, chooseTrump, createDeck, createRoom, dealInitial, dealRest,
  declineFullCourt, getLegalMoves, isForcedDealerTurn, joinTeam, modeLabel, pass, placeBid, revealBlindTrump,
  startGame, startRound, suitOf, teamOfSeat, validBidAmounts,
} from '../index.ts'
import { fullLobby, lobby, player, playRounds, seeded, setHands, startedRoom, teamTotals } from './helpers.ts'

const M4 = MODES[4]

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof GameError) return e.code
    throw e
  }
  return undefined
}

const bidding = (dealer = 3) => dealInitial(startRound(1, dealer, seeded(dealer + 3), 4))
function passAll(s: GameState, n: number): GameState {
  for (let i = 0; i < n; i++) s = pass(s, s.currentTurn!)
  return s
}

/** Players p0..p3 sit in seats 0..3. */
const roomAt = (game: GameState): Room => ({ ...startedRoom(seeded(7), 4), game })

function playOut(room: Room): Room {
  while (room.game!.phase === 'playing' || room.game!.phase === 'halfCourtPlay') {
    const g = room.game!
    const seat = g.currentTurn!
    room = applyGameAction(room, `p${seat}`, { type: 'play', card: getLegalMoves(g, seat)[0] })
  }
  return room
}

describe('4-player mode: rule values', () => {
  it('has its own config in rules.ts and the same scoring', () => {
    expect(M4).toEqual({
      players: 4, teamSize: 2, cardsPerDeal: 6, cardsPerPlayer: 12, tricksPerRound: 12,
      minBid: 7, maxBid: 12, forcedBid: 7, halfCourtTricks: 6, fullCourtTricks: 12,
    })
    expect(MODES[6]).toMatchObject({ cardsPerDeal: 4, tricksPerRound: 8, minBid: 5, maxBid: 8, forcedBid: 5, halfCourtTricks: 4 })
    expect(modeLabel(4)).toBe('4 players (2 vs 2)')
    expect(modeLabel(6)).toBe('6 players (3 vs 3)')
  })
})

describe('4-player mode: lobby', () => {
  it('is chosen when the room is created', () => {
    expect(createRoom('ABCDE', player(0), 0, 4).playerCount).toBe(4)
    expect(createRoom('ABCDE', player(0), 0).playerCount).toBe(6)
    expect(errorCode(() => createRoom('ABCDE', player(0), 0, 5 as 4))).toBe('BAD_MODE')
  })

  it('holds 4 players, 2 per team', () => {
    const room = lobby(4, 4)
    expect(errorCode(() => addPlayer(room, player(4)))).toBe('ROOM_FULL')
    let r = joinTeam(joinTeam(room, 'p0', 'A'), 'p1', 'A')
    expect(errorCode(() => joinTeam(r, 'p2', 'A'))).toBe('TEAM_FULL')
    r = joinTeam(r, 'p2', 'B')
    expect(canStartGame(r)).toEqual({ ok: false, reason: 'Team B needs 1 more player' })
  })

  it('cannot start until 4 players have joined with 2 on each team', () => {
    let room = lobby(3, 4)
    for (const [id, team] of [['p0', 'A'], ['p1', 'B'], ['p2', 'A']] as const) room = joinTeam(room, id, team)
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Waiting for 1 more player' })
    expect(errorCode(() => startGame(room, 'p0'))).toBe('CANNOT_START')
    room = addPlayer(room, player(3))
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Team B needs 1 more player' })
    room = joinTeam(room, 'p3', 'B')
    expect(canStartGame(room)).toEqual({ ok: true })
    const started = startGame(room, 'p0', seeded(2))
    expect(started.game!.players).toBe(4)
    expect(started.game!.hands).toHaveLength(4)
  })

  it('seats teams alternately: Team A in 0, 2 and Team B in 1, 3', () => {
    const seated = assignSeats(fullLobby(4).players)
    expect(seated.filter((p) => p.team === 'A').map((p) => p.seat)).toEqual([0, 2])
    expect(seated.filter((p) => p.team === 'B').map((p) => p.seat)).toEqual([1, 3])
    for (const p of startedRoom(seeded(1), 4).players) expect(teamOfSeat(p.seat!)).toBe(p.team)
  })

  it('picks the first dealer among the 4 seats', () => {
    const dealers = new Set<number>()
    for (let seed = 1; seed < 40; seed++) dealers.add(startGame(fullLobby(4), 'p0', seeded(seed)).game!.dealer)
    expect(dealers).toEqual(new Set([0, 1, 2, 3]))
  })
})

describe('4-player mode: dealing and bidding', () => {
  it('deals 6 cards each before bidding and 6 more after, from the same 48-card deck', () => {
    const start = startRound(1, 3, seeded(1), 4)
    expect(start.deck).toHaveLength(48)
    let s = dealInitial(start)
    for (const hand of s.hands) expect(hand).toHaveLength(6)
    expect(s.deck).toHaveLength(24)
    s = placeBid(s, 0, 7)
    s = passAll(s, 3)
    s = dealRest(chooseTrump(s, 0, 'S'))
    for (const hand of s.hands) expect(hand).toHaveLength(12)
    expect(s.deck).toHaveLength(0)
    expect(new Set(s.hands.flat()).size).toBe(48)
  })

  it('bids run from 7 to 12, clockwise from the dealer\'s left, once around', () => {
    let s = bidding(3)
    expect(s.currentTurn).toBe(0)
    expect(validBidAmounts(s)).toEqual([7, 8, 9, 10, 11, 12])
    expect(() => placeBid(s, 0, 6)).toThrow('between 7 and 12')
    expect(() => placeBid(s, 0, 13)).toThrow('between 7 and 12')
    s = placeBid(s, 0, 9)
    expect(validBidAmounts(s)).toEqual([10, 11, 12])
    s = passAll(s, 3)
    expect(s.phase).toBe('chooseTrump')
    expect(s.contract).toMatchObject({ declarer: 0, bid: 9, team: 'A' })
  })

  it('forces the dealer to bid 7 when the other 3 pass', () => {
    const s = passAll(bidding(1), 3)
    expect(isForcedDealerTurn(s)).toBe(true)
    expect(validBidAmounts(s)).toEqual([7])
    expect(() => pass(s, 1)).toThrow('must bid 7 or call Half court')
    expect(() => placeBid(s, 1, 8)).toThrow('must bid 7')
    const after = placeBid(s, 1, 7)
    expect(after.phase).toBe('dealerTrumpMode')
    expect(after.contract).toEqual({ type: 'bid', declarer: 1, team: 'B', bid: 7, forced: true })
  })

  it('picks the blind trump from the dealer\'s 6 newly dealt cards', () => {
    let s = passAll(bidding(2), 3)
    s = dealRest(chooseBlindTrump(placeBid(s, 2, 7), 2))
    const newCards = s.hands[2].slice(6, 12)
    expect(newCards).toHaveLength(6)
    const picked = new Set<Card>()
    for (let i = 0; i < 6; i++) {
      const revealed = revealBlindTrump(s, () => (i + 0.5) / 6)
      expect(newCards).toContain(revealed.blindTrumpCard)
      expect(revealed.trump).toBe(suitOf(revealed.blindTrumpCard!))
      picked.add(revealed.blindTrumpCard!)
    }
    expect(picked).toEqual(new Set(newCards))
    for (let seed = 1; seed < 30; seed++) {
      expect(s.hands[2].slice(0, 6)).not.toContain(revealBlindTrump(s, seeded(seed)).blindTrumpCard)
    }
  })
})

describe('4-player mode: half court and full court', () => {
  // Seat 0 holds the six top spades; nobody else has a spade.
  const spades = createDeck().filter((c) => suitOf(c) === 'S')
  const rest = createDeck().filter((c) => suitOf(c) !== 'S')

  it('half court is played by the declarer alone over the 6 cards of the first deal', () => {
    // Seat 0 declares and holds the six top spades; seat 2 (teammate) sits out.
    const hands: Card[][] = [spades.slice(0, 6), rest.slice(0, 6), rest.slice(6, 12), rest.slice(12, 18)]
    let s = setHands(bidding(3), hands)
    s = chooseTrump(callHalfCourt(s, 0), 0, 'none')
    expect(s.phase).toBe('halfCourtPlay')
    const room = playOut(roomAt(s))
    const g = room.game!
    expect(g.tricks).toHaveLength(6)
    expect(g.tricks.every((t) => t.plays.length === 3 && t.winner === 0)).toBe(true)
    expect(g.result).toMatchObject({ contractType: 'halfCourt', made: true, points: 10, tricksWon: { A: 6, B: 0 } })
    expect(g.hands[2]).toHaveLength(6) // the teammate never played
  })

  it('half court fails on the first trick lost', () => {
    // Seat 0 leads a low heart; seat 1 (Team B) holds the top hearts.
    const hands: Card[][] = [rest.slice(6, 12), rest.slice(0, 6), rest.slice(12, 18), rest.slice(18, 24)]
    let s = setHands(bidding(3), hands)
    s = chooseTrump(callHalfCourt(s, 0), 0, 'none')
    const room = playOut(roomAt(s))
    expect(room.game!.tricks).toHaveLength(1)
    expect(room.game!.result).toMatchObject({ made: false, points: -20 })
  })

  it('full court is played over all 12 tricks', () => {
    let s = placeBid(bidding(3), 0, 7)
    s = dealRest(chooseTrump(passAll(s, 3), 0, 'H'))
    expect(s.phase).toBe('fullCourtCall')
    s = setHands(s, [spades.slice(), rest.slice(0, 12), rest.slice(12, 24), rest.slice(24, 36)])
    s = declineFullCourt(s, 3)
    s = chooseTrump(callFullCourt(s, 2), 2, 'none')
    expect(s.currentTurn).toBe(2) // the declarer leads
    const room = playOut(roomAt(s))
    const g = room.game!
    // Seat 2 (Team A) leads, seat 0 (Team A) wins every spade trick after that.
    expect(g.tricks).toHaveLength(12)
    expect(g.result).toMatchObject({ contractType: 'fullCourt', declarer: 2, made: true, points: 20, replacedBid: 7 })
    expect(room.scores).toEqual({ A: 20, B: 0 })
  })

  it('needs all 4 players to say "No full court" before play starts', () => {
    let s = placeBid(bidding(3), 0, 7)
    s = dealRest(chooseTrump(passAll(s, 3), 0, 'H'))
    for (const seat of [0, 1, 2]) s = declineFullCourt(s, seat)
    expect(s.phase).toBe('fullCourtCall')
    s = declineFullCourt(s, 3)
    expect(s.phase).toBe('playing')
    expect(s.currentTurn).toBe(0)
  })
})

describe('4-player mode: many rounds', () => {
  it('rotates the dealer around 4 seats, keeps seats fixed, and adds up the scores', () => {
    const start = startedRoom(seeded(41), 4)
    const first = start.game!.dealer
    const seating = start.players.map((p) => ({ id: p.id, seat: p.seat, team: p.team }))
    const room = playRounds(start, 60, seeded(42), (_b, after) => {
      expect(after.players.map((p) => ({ id: p.id, seat: p.seat, team: p.team }))).toEqual(seating)
      for (const hand of after.game!.hands) expect(hand.length).toBeLessThanOrEqual(12)
    })
    room.history.forEach((h, i) => {
      expect(h.roundNo).toBe(i + 1)
      expect(h.dealer).toBe((first + i) % 4)
      if (h.contractType === 'bid') expect(h.bid).toBeGreaterThanOrEqual(7)
    })
    expect(room.scores).toEqual(teamTotals(room))
  })
})
