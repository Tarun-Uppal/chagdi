import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, MODES, type PlayerCount, type Room, applyGameAction, bidDefeated, createDeck,
  defeatThreshold, getLegalMoves, otherTeam, playCard, startRound, suitOf, totalTricks,
} from '../index.ts'
import { playRounds, seeded, startedRoom } from './helpers.ts'

/**
 * A number-bid round in play: Team A (seat 0) bid `bid`, the tricks so far
 * are `won`, and seat 1 (Team B) leads the Ace of Spades. Everyone else holds
 * a lower spade, so Team B wins the next trick.
 */
function midRound(players: PlayerCount, bid: number, won: { A: number; B: number }): GameState {
  const m = MODES[players]
  const left = m.tricksPerRound - won.A - won.B
  const spades = createDeck().filter((c) => suitOf(c) === 'S') // A, K, Q, ... high to low
  const others = createDeck().filter((c) => suitOf(c) !== 'S')
  const hands: Card[][] = Array.from({ length: players }, () => [])
  hands[1].push(spades[0])
  for (let seat = 0, k = 1; seat < players; seat++) if (seat !== 1) hands[seat].push(spades[k++])
  // Filler: the other suits first, then the spades nobody holds yet.
  const filler = [...others, ...spades.slice(players)]
  for (const hand of hands) while (hand.length < left) hand.push(filler.shift()!)
  return {
    ...startRound(1, players - 1, seeded(1), players),
    phase: 'playing',
    deck: [],
    hands,
    contract: { type: 'bid', declarer: 0, team: 'A', bid, forced: false },
    trump: 'none',
    fullCourtDeclines: Array.from({ length: players }, (_, s) => s),
    tricksWon: { ...won },
    tricks: Array.from({ length: won.A + won.B }, (_, i) => ({ plays: [], winner: i < won.A ? 0 : 1 })),
    currentTurn: 1,
  }
}

/** Plays one trick: seat 1 leads AS and the others follow with spades. */
function teamBWinsATrick(s: GameState): GameState {
  for (let i = 0; i < s.players; i++) {
    const seat = s.currentTurn!
    s = playCard(s, seat, getLegalMoves(s, seat).find((c) => suitOf(c) === 'S')!)
  }
  return s
}

describe('early round end when the bid can no longer be made', () => {
  it('uses tricksPerRound + 1 - bid: 9 - bid with 6 players, 13 - bid with 4', () => {
    for (let bid = 5; bid <= 8; bid++) expect(defeatThreshold({ players: 6 }, bid)).toBe(9 - bid)
    for (let bid = 7; bid <= 12; bid++) expect(defeatThreshold({ players: 4 }, bid)).toBe(13 - bid)
  })

  it('6 players, bid 5: ends as soon as Team B wins its 4th trick, scored as failed', () => {
    const s = teamBWinsATrick(midRound(6, 5, { A: 2, B: 3 }))
    expect(s.tricks).toHaveLength(6) // 2 tricks never played
    expect(s.phase).toBe('roundOver')
    expect(s.result).toMatchObject({ contractType: 'bid', team: 'A', bid: 5, made: false, points: -10, endedEarly: true })
    expect(s.result!.tricksWon).toEqual({ A: 2, B: 4 })
    expect(s.events.at(-1)).toMatchObject({ type: 'roundOver', made: false, endedEarly: true })
  })

  it('6 players, bid 5: keeps playing while the bid is still possible', () => {
    const s = teamBWinsATrick(midRound(6, 5, { A: 0, B: 2 })) // B has 3: A can still win 5
    expect(s.phase).toBe('playing')
    expect(bidDefeated(s)).toBe(false)
  })

  it('4 players, bid 7: ends when Team B wins its 6th trick', () => {
    const s = teamBWinsATrick(midRound(4, 7, { A: 1, B: 5 }))
    expect(s.phase).toBe('roundOver')
    expect(s.tricks).toHaveLength(7)
    expect(s.result).toMatchObject({ made: false, points: -10, endedEarly: true, tricksWon: { A: 1, B: 6 } })
    expect(teamBWinsATrick(midRound(4, 7, { A: 1, B: 4 })).phase).toBe('playing')
  })

  it('applies to every bid in both modes, exactly at the threshold', () => {
    for (const players of [6, 4] as const) {
      const m = MODES[players]
      for (let bid = m.minBid; bid <= m.maxBid; bid++) {
        const threshold = m.tricksPerRound + 1 - bid
        const ended = teamBWinsATrick(midRound(players, bid, { A: 0, B: threshold - 1 }))
        expect(ended.phase, `${players}p bid ${bid}`).toBe('roundOver')
        expect(ended.result).toMatchObject({ made: false, endedEarly: true })
        expect(ended.tricks.length).toBeLessThan(m.tricksPerRound)
        if (threshold >= 2) {
          expect(teamBWinsATrick(midRound(players, bid, { A: 0, B: threshold - 2 })).phase).toBe('playing')
        }
      }
    }
  })

  it('a maximum bid ends on the first trick lost', () => {
    expect(teamBWinsATrick(midRound(6, 8, { A: 0, B: 0 })).phase).toBe('roundOver')
    expect(teamBWinsATrick(midRound(4, 12, { A: 3, B: 0 })).result).toMatchObject({ endedEarly: true, points: -10 })
  })

  it('records the early end in the room history and scores -10', () => {
    let room: Room = { ...startedRoom(), game: midRound(6, 6, { A: 1, B: 2 }) }
    for (const seat of [1, 2, 3, 4, 5, 0]) {
      const g = room.game!
      room = applyGameAction(room, `p${seat}`, { type: 'play', card: getLegalMoves(g, seat).find((c) => suitOf(c) === 'S')! })
    }
    expect(room.game!.phase).toBe('roundOver')
    expect(room.scores).toEqual({ A: -10, B: 0 })
    expect(room.history[0]).toMatchObject({ contractType: 'bid', bid: 6, made: false, points: -10, endedEarly: true, tricksWon: { A: 1, B: 3 } })
  })

  it('in random play, a bid round ends early exactly when the bid becomes impossible', () => {
    for (const players of [6, 4] as const) {
      let sawEarly = false
      playRounds(startedRoom(seeded(players * 13), players), 80, seeded(players), (_before, after) => {
        const g = after.game!
        const c = g.contract
        if (g.phase === 'playing' && c?.type === 'bid') {
          expect(g.tricksWon[otherTeam(c.team)]).toBeLessThan(defeatThreshold(g, c.bid!))
        }
        const rec = after.history.at(-1)
        if (rec && after.history.length > _before.history.length) {
          const done = _before.game!
          if (rec.contractType !== 'bid') expect(rec.endedEarly).toBe(false)
          else if (rec.endedEarly) {
            sawEarly = true
            expect(rec.made).toBe(false)
            expect(rec.points).toBe(-10)
            expect(rec.tricksWon[otherTeam(rec.team)]).toBe(defeatThreshold(done, rec.bid!))
            expect(rec.tricksWon.A + rec.tricksWon.B).toBeLessThan(totalTricks(done))
          } else {
            expect(rec.tricksWon.A + rec.tricksWon.B).toBe(MODES[players].tricksPerRound)
          }
        }
      })
      expect(sawEarly).toBe(true)
    }
  })
})
