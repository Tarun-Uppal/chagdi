import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, type Room, RULES, SUITS, applyGameAction, buildRoomView, getLegalMoves, runDueSteps,
  scheduleAuto, setConnected, startRound,
} from '../index.ts'
import { playerAtSeat, seeded, seatsOf, startedRoom } from './helpers.ts'

const TURN_MS = RULES.turnTimeoutSeconds * 1000
const DEALT_AT = RULES.timing.dealing1Ms

/** These tests are about the timer, so the host has turned it on (it is off by default). */
const timerOn = (room: Room): Room => ({ ...room, settings: { turnTimerEnabled: true, turnTimeoutSeconds: 30 } })

/** A started 6-player room with the timer on, dealt and waiting on the first bidder at t = DEALT_AT. */
function biddingRoom(seed = 7): Room {
  const room = runDueSteps(runDueSteps(timerOn(startedRoom(seeded(seed))), 0), DEALT_AT)
  expect(room.game!.phase).toBe('bidding')
  return room
}

/** Applies an action, then schedules the timer for the new state at time t (as the server does). */
function act(room: Room, seat: number, action: Parameters<typeof applyGameAction>[2], t: number): Room {
  return scheduleAuto(applyGameAction(room, playerAtSeat(room, seat), action), t)
}

function lastEvent(room: Room) {
  return room.game!.events.findLast((e) => e.type === 'timeout')
}

/** Everyone passes to the dealer, who is then on the clock. */
function forcedDealerRoom(t: number): Room {
  let room = biddingRoom()
  for (let i = 0; i < 5; i++) room = act(room, room.game!.currentTurn!, { type: 'pass' }, t)
  expect(room.game!.currentTurn).toBe(room.game!.dealer)
  return room
}

/** A number bid by the first bidder (6), so they are choosing trump. */
function chooseTrumpRoom(t: number): Room {
  let room = biddingRoom()
  const first = room.game!.currentTurn!
  room = act(room, first, { type: 'bid', amount: 6 }, t)
  for (let i = 0; i < 5; i++) room = act(room, room.game!.currentTurn!, { type: 'pass' }, t)
  expect(room.game!.phase).toBe('chooseTrump')
  return room
}

/** Number bid, trump chosen and second deal done: everyone is answering the full court call at time t. */
function fullCourtCallRoom(t: number): Room {
  let room = chooseTrumpRoom(t)
  room = act(room, room.game!.contract!.declarer, { type: 'chooseTrump', trump: 'S' }, t)
  room = runDueSteps(room, t + RULES.timing.dealing2Ms)
  expect(room.game!.phase).toBe('fullCourtCall')
  return room
}

describe('turn timer', () => {
  it('starts a 30 second clock for the player on turn, visible to everyone', () => {
    const room = biddingRoom()
    const seat = room.game!.currentTurn!
    expect(RULES.turnTimeoutSeconds).toBe(30)
    expect(room.turnTimer).toMatchObject({ kind: 'turn', dueAt: DEALT_AT + TURN_MS, remainingMs: null })
    for (const p of room.players) {
      expect(buildRoomView(room, p.id, DEALT_AT).game!.timer).toEqual({
        kind: 'turn', seats: [seat], dueAt: DEALT_AT + TURN_MS, remainingMs: null, totalMs: TURN_MS,
      })
    }
  })

  it('restarts the clock on every move', () => {
    let room = biddingRoom()
    const t = DEALT_AT + 12_000
    room = act(room, room.game!.currentTurn!, { type: 'pass' }, t)
    expect(room.turnTimer!.dueAt).toBe(t + TURN_MS)
  })

  it('does nothing until the time is up', () => {
    const room = biddingRoom()
    expect(runDueSteps(room, DEALT_AT + TURN_MS - 1)).toBe(room)
  })

  it('bidding: passes for a player who runs out of time', () => {
    const room = biddingRoom()
    const seat = room.game!.currentTurn!
    const t = DEALT_AT + TURN_MS
    const after = runDueSteps(room, t)
    expect(after.game!.bids).toEqual([{ seat, call: 'pass' }])
    expect(after.game!.currentTurn).toBe((seat + 1) % 6)
    expect(lastEvent(after)).toMatchObject({ type: 'timeout', seats: [seat], move: 'pass' })
    expect(after.turnTimer!.dueAt).toBe(t + TURN_MS)
  })

  it('forced dealer bid: bids the minimum with blind trump', () => {
    const t = 50_000
    const room = forcedDealerRoom(t)
    const dealer = room.game!.dealer
    const after = runDueSteps(room, t + TURN_MS)
    const g = after.game!
    expect(g.contract).toEqual({ type: 'bid', declarer: dealer, team: dealer % 2 === 0 ? 'A' : 'B', bid: 5, forced: true })
    expect(g.blindTrump).toBe(true)
    expect(g.phase).toBe('dealing2')
    expect(lastEvent(after)).toMatchObject({ seats: [dealer], move: 'forcedBid' })
  })

  it('number bid trump choice: picks a random suit (and the pick varies)', () => {
    const t = 50_000
    const room = chooseTrumpRoom(t)
    const declarer = room.game!.contract!.declarer
    const picks = new Set<string>()
    for (let seed = 1; seed < 30; seed++) {
      const after = runDueSteps(room, t + TURN_MS, seeded(seed))
      expect(SUITS).toContain(after.game!.trump)
      expect(after.game!.phase).toBe('dealing2')
      expect(lastEvent(after)).toMatchObject({ seats: [declarer], move: 'trump' })
      picks.add(after.game!.trump!)
    }
    expect(picks.size).toBeGreaterThan(1)
  })

  it('forced dealer choosing how to set trump: picks a random suit', () => {
    const t = 50_000
    let room = forcedDealerRoom(t)
    room = act(room, room.game!.dealer, { type: 'bid', amount: 5 }, t)
    expect(room.game!.phase).toBe('dealerTrumpMode')
    const after = runDueSteps(room, t + TURN_MS, seeded(3))
    expect(SUITS).toContain(after.game!.trump)
    expect(after.game!.blindTrump).toBe(false)
    expect(after.game!.phase).toBe('dealing2')
  })

  it('half court and full court trump choice: picks a random suit', () => {
    const t = 50_000
    let room = biddingRoom()
    const caller = room.game!.currentTurn!
    room = act(room, caller, { type: 'halfCourt' }, t)
    let after = runDueSteps(room, t + TURN_MS, seeded(4))
    expect(SUITS).toContain(after.game!.trump)
    expect(after.game!.phase).toBe('halfCourtPlay')
    expect(after.game!.currentTurn).toBe(caller)

    room = act(fullCourtCallRoom(t), 2, { type: 'fullCourt' }, t)
    expect(room.game!.phase).toBe('fullCourtTrump')
    after = runDueSteps(room, t + TURN_MS, seeded(5))
    expect(SUITS).toContain(after.game!.trump)
    expect(after.game!.phase).toBe('playing')
    expect(after.game!.currentTurn).toBe(2)
  })

  it('full court call: answers "No full court" for everyone who has not answered', () => {
    const t = 50_000
    let room = fullCourtCallRoom(t)
    const callAt = t + RULES.timing.dealing2Ms
    room = act(room, 4, { type: 'noFullCourt' }, callAt + 5000)
    room = act(room, 1, { type: 'noFullCourt' }, callAt + 9000)
    // One shared clock for the whole call: answering doesn't restart it.
    expect(room.turnTimer!.dueAt).toBe(callAt + TURN_MS)
    expect(buildRoomView(room, 'p0', callAt).game!.timer!.seats).toEqual([0, 2, 3, 5])
    const after = runDueSteps(room, callAt + TURN_MS)
    expect(after.game!.fullCourtDeclines.slice().sort()).toEqual([0, 1, 2, 3, 4, 5])
    expect(after.game!.contract!.type).toBe('bid')
    expect(after.game!.phase).toBe('playing')
    expect(lastEvent(after)).toMatchObject({ seats: [0, 2, 3, 5], move: 'noFullCourt' })
  })

  it('card play: plays a random legal card and marks it', () => {
    const t = 50_000
    let room = fullCourtCallRoom(t)
    for (const seat of seatsOf(room.game!)) room = act(room, seat, { type: 'noFullCourt' }, t)
    const g = room.game!
    const seat = g.currentTurn!
    const legal = getLegalMoves(g, seat)
    expect(legal.length).toBeGreaterThan(1)
    const played = new Set<Card>()
    for (let seed = 1; seed < 30; seed++) {
      const after = runDueSteps(room, t + TURN_MS, seeded(seed))
      const play = after.game!.trick[0]
      expect(play.seat).toBe(seat)
      expect(legal).toContain(play.card)
      expect(play.auto).toBe('timeout')
      expect(after.game!.hands[seat]).not.toContain(play.card)
      expect(lastEvent(after)).toMatchObject({ seats: [seat], move: 'play' })
      played.add(play.card)
    }
    expect(played.size).toBeGreaterThan(1)

    // Following suit: the random card is still legal.
    let mid = runDueSteps(room, t + TURN_MS, seeded(1))
    const next = mid.game!.currentTurn!
    const mustPlay = getLegalMoves(mid.game!, next)
    mid = runDueSteps(mid, t + 2 * TURN_MS + RULES.autoplayDelayMs, seeded(2))
    expect(mustPlay).toContain(mid.game!.trick[1].card)
  })
})

describe('turn timer: pause on disconnect', () => {
  it('freezes while the game is paused and resumes with the time that was left', () => {
    let room = biddingRoom()
    const pauseAt = DEALT_AT + 10_000
    room = runDueSteps(setConnected(room, 'p3', false), pauseAt)
    expect(room.game!.phase).toBe('paused')
    expect(room.turnTimer).toMatchObject({ dueAt: null, remainingMs: 20_000 })
    expect(buildRoomView(room, 'p0', pauseAt).game!.timer).toMatchObject({ dueAt: null, remainingMs: 20_000 })

    // However long the pause, no move is made.
    const later = runDueSteps(room, pauseAt + 10 * 60_000)
    expect(later.game!.bids).toEqual([])
    expect(later).toBe(room) // and nothing to save on idle polls

    const resumeAt = pauseAt + 10 * 60_000
    room = runDueSteps(setConnected(later, 'p3', true), resumeAt)
    expect(room.game!.phase).toBe('bidding')
    expect(room.turnTimer).toMatchObject({ dueAt: resumeAt + 20_000, remainingMs: null })
    expect(runDueSteps(room, resumeAt + 19_999).game!.bids).toEqual([])
    expect(runDueSteps(room, resumeAt + 20_000).game!.bids).toHaveLength(1)
  })

  it('gives the player a few seconds after a pause that began with almost no time left', () => {
    let room = biddingRoom()
    room = runDueSteps(setConnected(room, 'p3', false), DEALT_AT + TURN_MS - 500)
    expect(room.turnTimer!.remainingMs).toBe(500)
    const resumeAt = DEALT_AT + 100_000
    room = runDueSteps(setConnected(room, 'p3', true), resumeAt)
    expect(room.turnTimer!.dueAt).toBe(resumeAt + RULES.resumeGraceMs)
  })
})

// ---------------------------------------------------------------- autoplay

/** Dealer 5, seat 0 to lead, trump Hearts, number bid by seat 0. */
function playingWith(hands: Card[][], extra: Partial<GameState> = {}): Room {
  const base = startRound(1, 5, seeded(2))
  const game: GameState = {
    ...base,
    phase: 'playing',
    deck: [],
    hands,
    contract: { type: 'bid', declarer: 0, team: 'A', bid: 5, forced: false },
    trump: 'H',
    fullCourtDeclines: [0, 1, 2, 3, 4, 5],
    currentTurn: 0,
    ...extra,
  }
  return { ...timerOn(startedRoom()), game, autoDueAt: null, turnTimer: null }
}

const HANDS: Card[][] = [
  ['AS', '3H', '3D', '3C'],
  ['KS', '4H', '4D', '4C'], // one spade: only legal card once spades are led
  ['QS', 'JS', '5D', '5C'], // two spades
  ['TS', '6H', '6D', '6C'],
  ['9S', '7H', '7D', '7C'],
  ['8S', '8H', '8D', '8C'],
]

describe('autoplay', () => {
  it('plays the only legal card after about a second, marked as auto-played', () => {
    const t = 10_000
    let room = scheduleAuto(playingWith(HANDS), t)
    expect(room.turnTimer!.kind).toBe('turn') // the leader has 4 legal cards
    room = act(room, 0, { type: 'play', card: 'AS' }, t)
    expect(room.turnTimer).toMatchObject({ kind: 'autoplay', dueAt: t + RULES.autoplayDelayMs })
    expect(RULES.autoplayDelayMs).toBe(1000)

    expect(runDueSteps(room, t + 999).game!.trick).toHaveLength(1)
    room = runDueSteps(room, t + 1000)
    expect(room.game!.trick[1]).toEqual({ seat: 1, card: 'KS', auto: 'autoplay' })
    // Autoplay is not a timeout: no "time's up" notice.
    expect(lastEvent(room)).toBeUndefined()
  })

  it('does not fire when more than one card is legal', () => {
    const t = 10_000
    let room = act(scheduleAuto(playingWith(HANDS), t), 0, { type: 'play', card: 'AS' }, t)
    room = runDueSteps(room, t + 1000) // seat 1 auto-plays KS
    expect(room.game!.currentTurn).toBe(2)
    expect(getLegalMoves(room.game!, 2)).toEqual(['QS', 'JS'])
    expect(room.turnTimer).toMatchObject({ kind: 'turn', dueAt: t + 1000 + TURN_MS })
    const later = runDueSteps(room, t + 1000 + TURN_MS - 1)
    expect(later.game!.trick).toHaveLength(2)
  })

  it('does not fire for the player leading a trick with several cards', () => {
    const room = scheduleAuto(playingWith(HANDS), 0)
    expect(runDueSteps(room, RULES.autoplayDelayMs * 5).game!.trick).toEqual([])
  })

  it('plays out the last card of the round for everyone, then scores the round', () => {
    const last: Card[][] = [['AS'], ['KS'], ['QS'], ['JS'], ['TS'], ['9S']]
    const room0 = playingWith(last, {
      tricksWon: { A: 5, B: 2 },
      tricks: Array.from({ length: 7 }, () => ({ plays: [], winner: 0 })),
    })
    let room = scheduleAuto(room0, 0)
    let t = 0
    for (let i = 0; i < 6; i++) {
      expect(room.turnTimer!.kind).toBe('autoplay')
      t += RULES.autoplayDelayMs
      room = runDueSteps(room, t)
    }
    const g = room.game!
    expect(g.phase).toBe('roundOver')
    expect(g.tricks.at(-1)!.plays.every((p) => p.auto === 'autoplay')).toBe(true)
    expect(g.result).toMatchObject({ made: true, points: 5, tricksWon: { A: 6, B: 2 } })
    expect(room.history).toHaveLength(1)
    expect(room.turnTimer).toBeNull() // nobody is timed on the round summary
  })
})
