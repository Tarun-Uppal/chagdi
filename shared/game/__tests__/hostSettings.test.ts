import { describe, expect, it } from 'vitest'
import {
  type Card, GameError, type GameState, RULES, type Room, applyGameAction, buildRoomView, createRoom, endGame,
  getLegalMoves, migrateRoom, resetScore, runDueSteps, scheduleAuto, startRound, updateSettings,
} from '../index.ts'
import { lobby, playRounds, playerAtSeat, player, randomStep, seeded, startedRoom } from './helpers.ts'

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof GameError) return e.code
    throw e
  }
  return undefined
}

const DEALT_AT = RULES.timing.dealing1Ms
const HOUR = 60 * 60 * 1000

/** A started 6-player room (timer at its default), dealt and waiting on the first bidder. */
function biddingRoom(room: Room = startedRoom()): Room {
  const r = runDueSteps(runDueSteps(room, 0), DEALT_AT)
  expect(r.game!.phase).toBe('bidding')
  return r
}

function pass(room: Room, t: number): Room {
  return scheduleAuto(applyGameAction(room, playerAtSeat(room, room.game!.currentTurn!), { type: 'pass' }), t)
}

describe('turn timer setting', () => {
  it('is off by default, at 30 seconds, for new rooms and for rooms from older versions', () => {
    expect(createRoom('ABCDE', player(0), 0).settings).toEqual({ turnTimerEnabled: false, turnTimeoutSeconds: 30 })
    const old = JSON.parse(JSON.stringify(startedRoom()))
    delete old.settings
    old.schema = 2
    expect(migrateRoom(old).settings).toEqual({ turnTimerEnabled: false, turnTimeoutSeconds: 30 })
  })

  it('only the host can change it, to 15, 30, 60 or 90 seconds', () => {
    const room = lobby(3)
    expect(errorCode(() => updateSettings(room, 'p1', { turnTimerEnabled: true }, 0))).toBe('NOT_HOST')
    expect(errorCode(() => updateSettings(startedRoom(), 'p2', { turnTimeoutSeconds: 60 }, 0))).toBe('NOT_HOST')
    expect(() => updateSettings(room, 'p0', { turnTimeoutSeconds: 45 }, 0)).toThrow('15, 30, 60, 90')
    for (const n of [15, 30, 60, 90]) expect(updateSettings(room, 'p0', { turnTimeoutSeconds: n }, 0).settings.turnTimeoutSeconds).toBe(n)
    expect(updateSettings(room, 'p0', { turnTimerEnabled: true }, 0).settings.turnTimerEnabled).toBe(true)
  })

  it('announces each change to everyone', () => {
    let room = updateSettings(lobby(3), 'p0', { turnTimerEnabled: true }, 5)
    room = updateSettings(room, 'p0', { turnTimeoutSeconds: 60 }, 6)
    room = updateSettings(room, 'p0', { turnTimerEnabled: false }, 7)
    expect(updateSettings(room, 'p0', { turnTimerEnabled: false }, 8)).toBe(room) // no change, no notice
    expect(room.notices).toEqual([
      { id: 1, at: 5, byName: 'Tarun', type: 'timer', enabled: true, seconds: 30, wasEnabled: false },
      { id: 2, at: 6, byName: 'Tarun', type: 'timer', enabled: true, seconds: 60, wasEnabled: true },
      { id: 3, at: 7, byName: 'Tarun', type: 'timer', enabled: false, seconds: 60, wasEnabled: true },
    ])
    expect(buildRoomView(room, 'p2', 0)).toMatchObject({ settings: { turnTimerEnabled: false, turnTimeoutSeconds: 60 }, notices: room.notices })
  })

  it('with the timer off, no random move ever fires and there is no countdown', () => {
    const room = biddingRoom()
    expect(room.turnTimer).toMatchObject({ kind: 'untimed', dueAt: null })
    expect(buildRoomView(room, 'p0', DEALT_AT).game!.timer).toMatchObject({ kind: 'untimed', dueAt: null })
    expect(runDueSteps(room, DEALT_AT + 24 * HOUR)).toBe(room)

    // Through three rounds: at every decision a player has to make, waiting an hour changes nothing.
    let waits = 0
    playRounds(room, 3, seeded(4), (_before, after) => {
      const scheduled = scheduleAuto(after, 0)
      if (scheduled.turnTimer?.kind !== 'untimed') return // a deal, autoplay or round summary
      waits++
      expect(runDueSteps(scheduled, HOUR).game).toEqual(after.game)
    })
    expect(waits).toBeGreaterThan(30)
  })

  it('autoplay still plays a single legal card with the timer off', () => {
    const hands: Card[][] = [
      ['AS', '3H'], ['KS', '4H'], ['QS', 'JS'], ['TS', '6H'], ['9S', '7H'], ['8S', '8H'],
    ]
    const game: GameState = {
      ...startRound(1, 5, seeded(2)),
      phase: 'playing', deck: [], hands, trump: 'H', currentTurn: 0,
      contract: { type: 'bid', declarer: 0, team: 'A', bid: 5, forced: false },
      fullCourtDeclines: [0, 1, 2, 3, 4, 5],
    }
    let room = scheduleAuto({ ...startedRoom(), game, turnTimer: null }, 0)
    expect(room.settings.turnTimerEnabled).toBe(false)
    room = scheduleAuto(applyGameAction(room, 'p0', { type: 'play', card: 'AS' }), 0)
    expect(room.turnTimer!.kind).toBe('autoplay')
    room = runDueSteps(room, RULES.autoplayDelayMs)
    expect(room.game!.trick[1]).toEqual({ seat: 1, card: 'KS', auto: 'autoplay' })
    expect(room.turnTimer!.kind).toBe('untimed') // seat 2 has two spades: waits as long as it takes
    expect(getLegalMoves(room.game!, 2)).toHaveLength(2)
  })

  it('turned on mid-game: applies from the next turn, not the current one', () => {
    let room = biddingRoom()
    const first = room.game!.currentTurn!
    const onAt = DEALT_AT + 5000
    room = scheduleAuto(updateSettings(room, 'p0', { turnTimerEnabled: true, turnTimeoutSeconds: 15 }, onAt), onAt)
    expect(room.turnTimer!.kind).toBe('untimed') // the current bidder is not put on the clock
    room = runDueSteps(room, onAt + HOUR)
    expect(room.game!.bids).toEqual([])

    const t = onAt + HOUR
    room = pass(room, t)
    expect(room.game!.bids).toEqual([{ seat: first, call: 'pass' }])
    expect(room.turnTimer).toMatchObject({ kind: 'turn', dueAt: t + 15_000 })
    expect(runDueSteps(room, t + 14_999).game!.bids).toHaveLength(1)
    const after = runDueSteps(room, t + 15_000)
    expect(after.game!.bids).toHaveLength(2)
    expect(after.game!.events.at(-2)).toMatchObject({ type: 'timeout', move: 'pass' })
  })

  it('turned off or shortened mid-game: the current turn keeps its clock, the next one follows the new setting', () => {
    const on = updateSettings(startedRoom(), 'p0', { turnTimerEnabled: true }, 0)
    let room = biddingRoom(on)
    expect(room.turnTimer).toMatchObject({ kind: 'turn', dueAt: DEALT_AT + 30_000 })

    // Shorter: the current turn still gets its 30 seconds.
    room = scheduleAuto(updateSettings(room, 'p0', { turnTimeoutSeconds: 15 }, DEALT_AT + 1000), DEALT_AT + 1000)
    expect(room.turnTimer!.dueAt).toBe(DEALT_AT + 30_000)
    room = runDueSteps(room, DEALT_AT + 30_000) // timeout: pass
    expect(room.game!.bids).toHaveLength(1)
    expect(room.turnTimer!.dueAt).toBe(DEALT_AT + 30_000 + 15_000)

    // Off: this turn's clock still runs out, then nobody is timed.
    const offAt = DEALT_AT + 31_000
    room = scheduleAuto(updateSettings(room, 'p0', { turnTimerEnabled: false }, offAt), offAt)
    room = runDueSteps(room, DEALT_AT + 45_000)
    expect(room.game!.bids).toHaveLength(2)
    expect(room.turnTimer!.kind).toBe('untimed')
    expect(runDueSteps(room, DEALT_AT + 45_000 + HOUR).game!.bids).toHaveLength(2)
  })

  it('survives End game: the next game uses the same setting', () => {
    const on = updateSettings(startedRoom(), 'p0', { turnTimerEnabled: true, turnTimeoutSeconds: 90 }, 0)
    expect(endGame(on, 'p0', 1).settings).toEqual({ turnTimerEnabled: true, turnTimeoutSeconds: 90 })
  })
})

describe('reset score', () => {
  function scoredGame(): Room {
    const room = playRounds(startedRoom(seeded(11)), 3, seeded(12))
    expect(room.scores).not.toEqual({ A: 0, B: 0 })
    return room
  }

  it('only the host can reset, and only during a game', () => {
    expect(errorCode(() => resetScore(scoredGame(), 'p3', 0))).toBe('NOT_HOST')
    expect(() => resetScore(lobby(6), 'p0', 0)).toThrow('no game score')
  })

  it('sets both scores to 0, keeps the history, and marks where the reset happened', () => {
    const room = scoredGame()
    const after = resetScore(room, 'p0', 500)
    expect(after.scores).toEqual({ A: 0, B: 0 })
    expect(after.history).toEqual(room.history)
    expect(after.scoreResets).toEqual([{ afterRounds: 3, byName: 'Tarun', at: 500 }])
    expect(after.notices.at(-1)).toMatchObject({ type: 'scoreReset', byName: 'Tarun', at: 500 })
    expect(buildRoomView(after, 'p4', 500)).toMatchObject({ scores: { A: 0, B: 0 }, scoreResets: after.scoreResets })
  })

  it('a round in progress carries on and is scored onto the reset totals', () => {
    let room = scoredGame()
    // Step into the next round's trick play, then reset mid-round.
    const rng = seeded(13)
    while (room.game!.phase !== 'playing' && room.game!.phase !== 'halfCourtPlay') room = randomStep(room, rng)
    expect(room.history).toHaveLength(3)
    const phase = room.game!.phase
    room = resetScore(room, 'p0', 900)
    expect(room.game!.phase).toBe(phase) // the round is untouched
    room = playRounds(room, 1, rng)
    const rec = room.history.at(-1)!
    const expected = { A: 0, B: 0 }
    expected[rec.team] += rec.points
    expect(room.scores).toEqual(expected)
    expect(rec.totals).toEqual(expected) // running totals restart from 0 after the marker
    expect(room.scoreResets[0].afterRounds).toBe(3)
  })

  it('a new game starts with no reset markers', () => {
    const reset = resetScore(scoredGame(), 'p0', 1)
    expect(endGame(reset, 'p0', 2).scoreResets).toEqual([])
  })
})
