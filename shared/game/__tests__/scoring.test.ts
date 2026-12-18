import { describe, expect, it } from 'vitest'
import {
  type GameState, type Room, RULES, applyGameAction, buildRoomView, scoreRound, setConnected, startRound,
} from '../index.ts'
import { playRounds, playerAtSeat, seeded, startedRoom, teamTotals } from './helpers.ts'

function finished(type: 'bid' | 'halfCourt' | 'fullCourt', team: 'A' | 'B', won: number, bid: number | null = null): GameState {
  const total = type === 'halfCourt' ? 4 : 8
  const lost = type === 'bid' ? 8 - won : Math.min(1, total - won)
  return {
    ...startRound(1, 0, seeded(1)),
    contract: { type, declarer: team === 'A' ? 0 : 1, team, bid, forced: false },
    trump: 'S',
    tricksWon: team === 'A' ? { A: won, B: lost } : { A: lost, B: won },
    tricks: Array.from({ length: won + lost }, () => ({ plays: [], winner: 0 })),
  }
}

describe('scoring', () => {
  it('number bid: +5 when the team makes at least its bid, -10 otherwise', () => {
    expect(scoreRound(finished('bid', 'A', 6, 6))).toMatchObject({ made: true, points: 5 })
    expect(scoreRound(finished('bid', 'A', 8, 6))).toMatchObject({ made: true, points: 5 })
    expect(scoreRound(finished('bid', 'B', 5, 6))).toMatchObject({ made: false, points: -10, team: 'B' })
    expect(scoreRound(finished('bid', 'B', 7, 8))).toMatchObject({ made: false, points: -10 })
  })

  it('half court: +10 / -20; full court: +20 / -40', () => {
    expect(scoreRound(finished('halfCourt', 'A', 4))).toMatchObject({ made: true, points: 10 })
    expect(scoreRound(finished('halfCourt', 'A', 2))).toMatchObject({ made: false, points: -20 })
    expect(scoreRound(finished('fullCourt', 'B', 8))).toMatchObject({ made: true, points: 20 })
    expect(scoreRound(finished('fullCourt', 'B', 0))).toMatchObject({ made: false, points: -40 })
  })

  it('reads every value from the rules config', () => {
    expect(RULES.scores).toEqual({
      bid: { made: 5, failed: -10 },
      halfCourt: { made: 10, failed: -20 },
      fullCourt: { made: 20, failed: -40 },
    })
  })

  it('never changes the non-contract team\'s score, and scores can go negative', () => {
    let sawNegative = false
    playRounds(startedRoom(seeded(31)), 60, seeded(32), (before, after) => {
      if (after.history.length === before.history.length) return
      const rec = after.history.at(-1)!
      const other = rec.team === 'A' ? 'B' : 'A'
      expect(after.scores[other]).toBe(before.scores[other])
      expect(after.scores[rec.team]).toBe(before.scores[rec.team] + rec.points)
      expect(rec.totals).toEqual(after.scores)
      if (after.scores.A < 0 || after.scores.B < 0) sawNegative = true
    })
    expect(sawNegative).toBe(true)
  })
})

describe('disconnect and reconnect', () => {
  it('continues playing while a player is disconnected and marks them offline', () => {
    let room: Room = playRounds(startedRoom(seeded(3)), 1, seeded(4))
    const phase = room.game!.phase
    room = setConnected(room, 'p3', false)
    expect(room.game!.phase).toBe(phase)
    expect(room.players.find((p) => p.id === 'p3')!.connected).toBe(false)
    expect(buildRoomView(room, 'p0', 0).game!.phase).toBe(phase)
    // Connected players can still act without interruption
    room = applyGameAction(room, playerAtSeat(room, 0), { type: 'ready' })
    expect(room.game!.ready).toContain(0)

    room = setConnected(room, 'p4', false)
    room = setConnected(room, 'p3', true)
    expect(room.game!.phase).toBe(phase)
    expect(room.players.find((p) => p.id === 'p3')!.connected).toBe(true)
    expect(room.players.find((p) => p.id === 'p4')!.connected).toBe(false)

    room = setConnected(room, 'p4', true)
    expect(room.game!.phase).toBe(phase)
    // Seat and team are untouched by the disconnect.
    expect(room.players.find((p) => p.id === 'p3')).toMatchObject({ seat: 3, team: 'B' })
  })
})

describe('teams across many rounds', () => {
  it('teams and seats never change, the dealer rotates clockwise, and totals add up', () => {
    const start = startedRoom(seeded(77))
    const seating = start.players.map((p) => ({ id: p.id, team: p.team, seat: p.seat }))
    const firstDealer = start.game!.dealer
    const room = playRounds(start, 120, seeded(78), (_before, after) => {
      expect(after.players.map((p) => ({ id: p.id, team: p.team, seat: p.seat }))).toEqual(seating)
    })
    expect(room.history).toHaveLength(120)
    room.history.forEach((h, i) => {
      expect(h.roundNo).toBe(i + 1)
      expect(h.dealer).toBe((firstDealer + i) % 6)
      expect(h.team).toBe(h.declarer % 2 === 0 ? 'A' : 'B')
    })
    expect(room.scores).toEqual(teamTotals(room))
    const types = new Set(room.history.map((h) => h.contractType))
    expect(types.has('bid')).toBe(true)
    expect(types.has('halfCourt')).toBe(true)
  })
})
