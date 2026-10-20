import { describe, expect, it } from 'vitest'
import {
  GameError, addPlayer, assignSeats, canStartGame, joinTeam, movePlayer, removePlayer, renameTeam,
  reorderPlayer, startGame, teamMembers, teamOfSeat,
} from '../index.ts'
import { fullLobby, lobby, player, seeded, startedRoom } from './helpers.ts'

function errorCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (e instanceof GameError) return e.code
    throw e
  }
  return undefined
}

describe('lobby: starting the game', () => {
  it('cannot start with fewer than 6 players', () => {
    let room = lobby(4)
    room = joinTeam(room, 'p0', 'A')
    room = joinTeam(room, 'p1', 'B')
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Waiting for 2 more players' })
    expect(canStartGame(lobby(5))).toEqual({ ok: false, reason: 'Waiting for 1 more player' })
    expect(() => startGame(room, 'p0')).toThrow('Waiting for 2 more players')
  })

  it('cannot start with uneven teams or unassigned players', () => {
    let room = lobby(6)
    for (const [id, team] of [['p0', 'A'], ['p1', 'A'], ['p2', 'A'], ['p3', 'B'], ['p4', 'B']] as const) {
      room = joinTeam(room, id, team)
    }
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Team B needs 1 more player' })
    room = renameTeam(room, 'p0', 'B', 'Tigers')
    expect(canStartGame(room)).toEqual({ ok: false, reason: 'Tigers needs 1 more player' })
    expect(errorCode(() => startGame(room, 'p0'))).toBe('CANNOT_START')
  })

  it('starts with 6 players split 3 / 3', () => {
    const room = fullLobby()
    expect(canStartGame(room)).toEqual({ ok: true })
    const started = startGame(room, 'p0', seeded(3))
    expect(started.status).toBe('playing')
    expect(started.game!.phase).toBe('dealing1')
    expect(started.game!.dealer).toBeGreaterThanOrEqual(0)
    expect(started.game!.dealer).toBeLessThan(6)
  })

  it('only the host can start', () => {
    expect(errorCode(() => startGame(fullLobby(), 'p1'))).toBe('NOT_HOST')
  })

  it('picks the first dealer at random', () => {
    const dealers = new Set<number>()
    for (let seed = 1; seed < 60; seed++) dealers.add(startGame(fullLobby(), 'p0', seeded(seed)).game!.dealer)
    expect(dealers.size).toBe(6)
  })
})

describe('lobby: joining', () => {
  it('rejects a 7th player with "Room is full"', () => {
    const room = lobby(6)
    expect(() => addPlayer(room, player(6))).toThrow('Room is full')
    expect(errorCode(() => addPlayer(room, player(6)))).toBe('ROOM_FULL')
  })

  it('rejects usernames already taken in the room (case-insensitive)', () => {
    const room = lobby(2)
    expect(errorCode(() => addPlayer(room, { id: 'x', token: 'x', username: 'tarun' }))).toBe('NAME_TAKEN')
    expect(errorCode(() => addPlayer(room, { id: 'x', token: 'x', username: '  PRIYA ' }))).toBe('NAME_TAKEN')
  })

  it('requires 2-16 character usernames', () => {
    const room = lobby(1)
    expect(errorCode(() => addPlayer(room, { id: 'x', token: 'x', username: 'A' }))).toBe('BAD_NAME')
    expect(errorCode(() => addPlayer(room, { id: 'x', token: 'x', username: 'x'.repeat(17) }))).toBe('BAD_NAME')
    expect(addPlayer(room, { id: 'x', token: 'x', username: 'Al' }).players).toHaveLength(2)
  })

  it('rejects new players once the game has started', () => {
    const room = removePlayerFromStarted()
    expect(errorCode(() => addPlayer(room, player(6)))).toBe('STARTED')
  })

  it('passes host to the next player when the host leaves the lobby', () => {
    const room = removePlayer(lobby(3), 'p0', 'p0')
    expect(room.hostId).toBe('p1')
    expect(room.players).toHaveLength(2)
  })
})

/** A started room with one seat artificially freed, to prove the "started" check is independent of "full". */
function removePlayerFromStarted() {
  const room = startedRoom()
  return { ...room, players: room.players.slice(0, 5) }
}

describe('lobby: teams', () => {
  it('caps each team at 3 players', () => {
    let room = lobby(6)
    room = joinTeam(room, 'p0', 'A')
    room = joinTeam(room, 'p1', 'A')
    room = joinTeam(room, 'p2', 'A')
    expect(errorCode(() => joinTeam(room, 'p3', 'A'))).toBe('TEAM_FULL')
    expect(errorCode(() => movePlayer(room, 'p0', 'p3', 'A'))).toBe('TEAM_FULL')
    expect(teamMembers(room, 'A')).toHaveLength(3)
  })

  it('lets players switch teams freely while there is room', () => {
    let room = lobby(6)
    room = joinTeam(room, 'p0', 'A')
    room = joinTeam(room, 'p0', 'B')
    expect(teamMembers(room, 'A')).toHaveLength(0)
    expect(teamMembers(room, 'B').map((p) => p.id)).toEqual(['p0'])
    room = joinTeam(room, 'p0', null)
    expect(room.players.find((p) => p.id === 'p0')!.team).toBeNull()
  })

  it('blocks switching into a full team, and frees a slot when someone leaves it', () => {
    let room = lobby(6)
    for (const id of ['p0', 'p1', 'p2']) room = joinTeam(room, id, 'B')
    room = joinTeam(room, 'p3', 'A')
    expect(errorCode(() => joinTeam(room, 'p3', 'B'))).toBe('TEAM_FULL')
    room = joinTeam(room, 'p2', 'A')
    room = joinTeam(room, 'p3', 'B')
    expect(teamMembers(room, 'B').map((p) => p.id)).toEqual(['p0', 'p1', 'p3'])
  })

  it('only the host can move players or rename teams', () => {
    const room = lobby(3)
    expect(errorCode(() => movePlayer(room, 'p1', 'p2', 'A'))).toBe('NOT_HOST')
    expect(errorCode(() => renameTeam(room, 'p1', 'A', 'Lions'))).toBe('NOT_HOST')
    expect(renameTeam(room, 'p0', 'A', 'Lions').teamNames.A).toBe('Lions')
    expect(movePlayer(room, 'p0', 'p2', 'B').players.find((p) => p.id === 'p2')!.team).toBe('B')
  })

  it('locks teams once the game starts', () => {
    const room = startedRoom()
    expect(errorCode(() => joinTeam(room, 'p0', 'B'))).toBe('LOCKED')
    expect(errorCode(() => movePlayer(room, 'p0', 'p1', 'A'))).toBe('LOCKED')
    expect(errorCode(() => reorderPlayer(room, 'p0', 'p2', 1))).toBe('LOCKED')
  })
})

describe('assignSeats', () => {
  it('puts teammates in alternating seats: A in 0, 2, 4 and B in 1, 3, 5', () => {
    const seated = assignSeats(fullLobby().players)
    for (const p of seated) expect(teamOfSeat(p.seat!)).toBe(p.team)
    expect(seated.filter((p) => p.team === 'A').map((p) => p.seat)).toEqual([0, 2, 4])
    expect(seated.filter((p) => p.team === 'B').map((p) => p.seat)).toEqual([1, 3, 5])
  })

  it('follows the order players joined their team', () => {
    let room = lobby(6)
    for (const id of ['p5', 'p1', 'p3']) room = joinTeam(room, id, 'A')
    for (const id of ['p4', 'p0', 'p2']) room = joinTeam(room, id, 'B')
    const seatOf = Object.fromEntries(assignSeats(room.players).map((p) => [p.id, p.seat]))
    expect(seatOf).toEqual({ p5: 0, p1: 2, p3: 4, p4: 1, p0: 3, p2: 5 })
  })

  it('respects the host reordering seats within a team', () => {
    let room = fullLobby() // A: p0, p2, p4
    room = reorderPlayer(room, 'p0', 'p4', -1) // A: p0, p4, p2
    room = reorderPlayer(room, 'p0', 'p0', 1) // A: p4, p0, p2
    const started = startGame(room, 'p0', seeded(1))
    const seatOf = Object.fromEntries(started.players.map((p) => [p.id, p.seat]))
    expect([seatOf.p4, seatOf.p0, seatOf.p2]).toEqual([0, 2, 4])
    expect([seatOf.p1, seatOf.p3, seatOf.p5]).toEqual([1, 3, 5])
  })

  it('refuses to seat anyone without a team', () => {
    expect(() => assignSeats(lobby(6).players)).toThrow()
  })
})
