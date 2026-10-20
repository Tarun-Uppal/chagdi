import {
  type Card, type GameState, type Rng, type Room, type TeamId, SUITS, addPlayer, advanceAuto, applyGameAction,
  autoDelay, createRoom, getLegalMoves, joinTeam, startGame, validBidAmounts,
} from '../index.ts'

/** Deterministic PRNG so tests are repeatable. */
export function seeded(seed = 1): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const NAMES = ['Tarun', 'Priya', 'Arjun', 'Meera', 'Kabir', 'Sana', 'Dev']

export function player(i: number) {
  return { id: `p${i}`, token: `t${i}`, username: NAMES[i] }
}

/** A lobby with `count` players and nobody on a team yet. p0 is the host. */
export function lobby(count: number): Room {
  let room = createRoom('ABCDE', player(0), 0)
  for (let i = 1; i < count; i++) room = addPlayer(room, player(i))
  return room
}

/** Six players; even-indexed players on Team A, odd on Team B (in join order). */
export function fullLobby(): Room {
  let room = lobby(6)
  for (let i = 0; i < 6; i++) room = joinTeam(room, `p${i}`, i % 2 === 0 ? 'A' : 'B')
  return room
}

export function startedRoom(rng: Rng = seeded(7)): Room {
  return startGame(fullLobby(), 'p0', rng)
}

export function playerAtSeat(room: Room, seat: number): string {
  return room.players.find((p) => p.seat === seat)!.id
}

export function setHands(s: GameState, hands: Card[][]): GameState {
  return { ...s, hands: hands.map((h) => h.slice()) }
}

export function teamTotals(room: Room): Record<TeamId, number> {
  const t = { A: 0, B: 0 }
  for (const h of room.history) t[h.team] += h.points
  return t
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)]
}

/** Advances a started room by one step, choosing random legal actions. */
export function randomStep(room: Room, rng: Rng): Room {
  if (autoDelay(room) !== null) return advanceAuto(room, rng)
  const g = room.game!
  const at = (seat: number) => playerAtSeat(room, seat)
  switch (g.phase) {
    case 'bidding': {
      const who = at(g.currentTurn!)
      const r = rng()
      const bids = validBidAmounts(g)
      if (r < 0.04) return applyGameAction(room, who, { type: 'halfCourt' }, rng)
      if (r < 0.35 && bids.length > 0) return applyGameAction(room, who, { type: 'bid', amount: pick(bids, rng) }, rng)
      try {
        return applyGameAction(room, who, { type: 'pass' }, rng)
      } catch {
        return applyGameAction(room, who, { type: 'bid', amount: bids[0] }, rng) // forced dealer
      }
    }
    case 'dealerTrumpMode':
      return rng() < 0.5
        ? applyGameAction(room, at(g.dealer), { type: 'blindTrump' }, rng)
        : applyGameAction(room, at(g.dealer), { type: 'chooseTrump', trump: pick(SUITS, rng) }, rng)
    case 'chooseTrump':
      return applyGameAction(room, at(g.contract!.declarer), { type: 'chooseTrump', trump: pick(SUITS, rng) }, rng)
    case 'halfCourtTrump':
    case 'fullCourtTrump':
      return applyGameAction(room, at(g.contract!.declarer), { type: 'chooseTrump', trump: pick([...SUITS, 'none'] as const, rng) }, rng)
    case 'fullCourtCall': {
      const seat = [0, 1, 2, 3, 4, 5].find((s) => !g.fullCourtDeclines.includes(s))!
      return applyGameAction(room, at(seat), { type: rng() < 0.03 ? 'fullCourt' : 'noFullCourt' }, rng)
    }
    case 'playing':
    case 'halfCourtPlay': {
      const seat = g.currentTurn!
      return applyGameAction(room, at(seat), { type: 'play', card: pick(getLegalMoves(g, seat), rng) }, rng)
    }
    case 'handOver': {
      const seat = [0, 1, 2, 3, 4, 5].find((s) => !g.ready.includes(s))!
      return applyGameAction(room, at(seat), { type: 'ready' }, rng)
    }
    default:
      throw new Error(`randomStep: unexpected phase ${g.phase}`)
  }
}

/** Plays random legal moves until the given number of hands have been recorded. */
export function playHands(room: Room, hands: number, rng: Rng, onStep?: (before: Room, after: Room) => void): Room {
  const target = room.history.length + hands
  let guard = 0
  while (room.history.length < target) {
    const next = randomStep(room, rng)
    onStep?.(room, next)
    room = next
    if (++guard > hands * 500) throw new Error('playHands: no progress')
  }
  return room
}
