import { describe, expect, it } from 'vitest'
import {
  GameError, RULES, type Room, applyGameAction, buildRoomView, canStartGame, endGame, joinTeam, migrateRoom, runDueSteps,
  startGame,
} from '../index.ts'
import { playRounds, playerAtSeat, seeded, startedRoom } from './helpers.ts'

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof GameError) return e.code
    throw e
  }
  return undefined
}

/** A game with a few rounds scored, so there is something to reset. */
function playedGame(mode: 4 | 6 = 6): Room {
  const room = playRounds(startedRoom(seeded(5), mode), 4, seeded(6))
  expect(room.history.length).toBeGreaterThanOrEqual(4)
  return room
}

describe('End game', () => {
  it('only the host can end the game, and only while one is being played', () => {
    const room = playedGame()
    expect(errorCode(() => endGame(room, 'p1', 1000))).toBe('NOT_HOST')
    const lobby = endGame(room, 'p0', 1000)
    expect(() => endGame(lobby, 'p0', 2000)).toThrow('no game to end')
  })

  it('returns everyone to the lobby of the same room with names and teams kept', () => {
    const room = playedGame()
    const after = endGame(room, 'p0', 1000)
    expect(after.status).toBe('lobby')
    expect(after.code).toBe(room.code)
    expect(after.hostId).toBe(room.hostId)
    expect(after.expiresAt).toBe(room.expiresAt) // only the 48-hour expiry deletes the room
    expect(after.game).toBeNull()
    expect(after.turnTimer).toBeNull()
    expect(after.autoDueAt).toBeNull()
    expect(after.players.map((p) => [p.id, p.username, p.team, p.token]))
      .toEqual(room.players.map((p) => [p.id, p.username, p.team, p.token]))
    expect(after.players.every((p) => p.seat === null)).toBe(true)
  })

  it('resets the scores and round history, and keeps the final score as the last game', () => {
    const room = playedGame()
    const after = endGame(room, 'p0', 1234)
    expect(after.scores).toEqual({ A: 0, B: 0 })
    expect(after.history).toEqual([])
    expect(after.lastGame).toEqual({ teamNames: room.teamNames, scores: room.scores, rounds: room.history.length, endedAt: 1234 })
    expect(buildRoomView(after, 'p3', 1234)).toMatchObject({ status: 'lobby', lastGame: after.lastGame, game: null })
  })

  it('lets players switch teams and the host start a new game from zero', () => {
    let room = endGame(playedGame(), 'p0', 1000)
    expect(canStartGame(room)).toEqual({ ok: true })
    room = joinTeam(room, 'p1', null)
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Team B needs 1 more player' })
    room = joinTeam(room, 'p1', 'B')
    const next = startGame(room, 'p0', seeded(9))
    expect(next.status).toBe('playing')
    expect(next.scores).toEqual({ A: 0, B: 0 })
    expect(next.history).toEqual([])
    expect(next.game!.roundNo).toBe(1)
    expect(next.lastGame).toEqual(room.lastGame)
  })

  it('swapping two players between teams changes their seats in the next game', () => {
    let room = endGame(playedGame(), 'p0', 1000)
    room = joinTeam(room, 'p1', null)
    room = joinTeam(room, 'p0', 'B')
    room = joinTeam(room, 'p1', 'A')
    const next = startGame(room, 'p0', seeded(9))
    expect(next.players.find((p) => p.id === 'p0')!.seat! % 2).toBe(1)
    expect(next.players.find((p) => p.id === 'p1')!.seat! % 2).toBe(0)
  })

  it('works in a 4-player room', () => {
    const after = endGame(playedGame(4), 'p0', 1000)
    expect(after.players).toHaveLength(4)
    expect(after.playerCount).toBe(4)
    expect(canStartGame(after)).toEqual({ ok: true })
  })
})

describe('migrating rooms stored by the previous version', () => {
  /** Rebuilds a room in the schema 1 shape: "hand" names, no mode, no timer. */
  function asSchema1(room: Room): Room {
    const old = JSON.parse(JSON.stringify(room))
    delete old.schema
    delete old.playerCount
    delete old.turnTimer
    delete old.lastGame
    old.history = old.history.map(({ roundNo, ...h }: Record<string, unknown>) => {
      delete h.endedEarly
      return { handNo: roundNo, ...h }
    })
    const g = old.game
    g.handNo = g.roundNo
    delete g.roundNo
    delete g.players
    if (g.phase === 'roundOver') g.phase = 'handOver'
    if (g.pausedPhase === 'roundOver') g.pausedPhase = 'handOver'
    if (g.result) delete g.result.endedEarly
    g.events = g.events.map((e: { type: string; endedEarly?: boolean }) => {
      if (e.type !== 'roundOver') return e
      const rest = { ...e }
      delete rest.endedEarly
      return { ...rest, type: 'handOver' }
    })
    return old
  }

  /** Plays to the end of a round so the round-over state and events exist. */
  function atRoundOver(): Room {
    // playRounds stops on the step that scores the round, i.e. in the round-over phase.
    const room = playRounds(startedRoom(seeded(12)), 2, seeded(13))
    expect(room.game!.phase).toBe('roundOver')
    return room
  }

  it('renames hands to rounds and fills in the new fields', () => {
    const current = atRoundOver()
    const old = asSchema1(current)
    expect(JSON.stringify(old)).toContain('handOver')
    const migrated = migrateRoom(old)
    expect(migrated).toEqual({ ...current, turnTimer: null, lastGame: null, history: current.history.map((h) => ({ ...h, endedEarly: false })), game: { ...current.game!, result: { ...current.game!.result!, endedEarly: false }, events: current.game!.events.map((e) => (e.type === 'roundOver' ? { ...e, endedEarly: false } : e)) } })
    expect(migrated.playerCount).toBe(6)
    expect(migrated.game!.players).toBe(6)
    expect(migrated.game!.phase).toBe('roundOver')
    expect(JSON.stringify(migrated)).not.toMatch(/hand(No|Over)/)
  })

  it('leaves current rooms untouched', () => {
    const room = startedRoom()
    expect(migrateRoom(room)).toBe(room)
  })

  it('a migrated room plays on: everyone readies and the next round deals', () => {
    let room = migrateRoom(asSchema1(atRoundOver()))
    const rounds = room.history.length
    for (let seat = 0; seat < 6; seat++) room = applyGameAction(room, playerAtSeat(room, seat), { type: 'ready' })
    expect(room.game!.roundNo).toBe(rounds + 1)
    room = runDueSteps(runDueSteps(room, 10_000), 10_000 + RULES.timing.dealing1Ms)
    expect(room.game!.phase).toBe('bidding')
    expect(room.turnTimer).not.toBeNull()
  })

  it('upgrades a paused room waiting on the round summary', () => {
    const current = atRoundOver()
    const paused = { ...current, game: { ...current.game!, phase: 'paused' as const, pausedPhase: 'roundOver' as const } }
    expect(migrateRoom(asSchema1(paused)).game!.pausedPhase).toBe('roundOver')
  })
})
