import {
  type Card, type GameState, type PlayerCount, type Rng, type Room, type TeamId, type Variant, SUITS, addPlayer,
  advanceAuto, applyGameAction, autoDelay, canDeclareKQ, canRevealTrump, createRoom, getLegalMoves, joinTeam,
  startGame, suitOf, validBidAmounts,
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
export function lobby(count: number, mode: PlayerCount = 6, variant: Variant = 'chagdi'): Room {
  let room = createRoom('ABCDE', player(0), 0, mode, variant)
  for (let i = 1; i < count; i++) room = addPlayer(room, player(i))
  return room
}

/** A full room; even-indexed players on Team A, odd on Team B (in join order). */
export function fullLobby(mode: PlayerCount = 6, variant: Variant = 'chagdi'): Room {
  let room = lobby(mode, mode, variant)
  for (let i = 0; i < mode; i++) room = joinTeam(room, `p${i}`, i % 2 === 0 ? 'A' : 'B')
  return room
}

export function startedRoom(rng: Rng = seeded(7), mode: PlayerCount = 6): Room {
  return startGame(fullLobby(mode), 'p0', rng)
}

/** A started 28 room: p0..p3, Team A in seats 0 and 2. */
export function started28(rng: Rng = seeded(7)): Room {
  return startGame(fullLobby(4, 'twentyEight'), 'p0', rng)
}

export const seatsOf = (g: Pick<GameState, 'players'>) => Array.from({ length: g.players }, (_, s) => s)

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
    case 'halfCourtTrump':
    case 'fullCourtTrump': {
      const declarer = g.contract!.declarer
      if (g.variant === 'twentyEight') {
        // 28: keep the hidden trump, choose no trump, or place a random card face down.
        const r = rng()
        if (g.phase === 'fullCourtTrump' && r < 0.4) return applyGameAction(room, at(declarer), { type: 'keepTrump' }, rng)
        if (r < 0.15) return applyGameAction(room, at(declarer), { type: 'chooseTrump', trump: 'none' }, rng)
        const card = pick(g.hands[declarer], rng)
        return applyGameAction(room, at(declarer), { type: 'chooseTrump', trump: suitOf(card), card }, rng)
      }
      const options = g.phase === 'chooseTrump' ? SUITS : ([...SUITS, 'none'] as const)
      return applyGameAction(room, at(declarer), { type: 'chooseTrump', trump: pick(options, rng) }, rng)
    }
    case 'fullCourtCall': {
      const seat = seatsOf(g).find((s) => !g.fullCourtDeclines.includes(s))!
      return applyGameAction(room, at(seat), { type: rng() < 0.03 ? 'fullCourt' : 'noFullCourt' }, rng)
    }
    case 'playing':
    case 'halfCourtPlay': {
      const seat = g.currentTurn!
      // 28: sometimes declare K-Q or ask for the hidden trump first.
      const kqSeat = seatsOf(g).find((s) => canDeclareKQ(g, s))
      if (kqSeat !== undefined && rng() < 0.7) return applyGameAction(room, at(kqSeat), { type: 'declareKQ' }, rng)
      if (canRevealTrump(g, seat) && rng() < 0.5) return applyGameAction(room, at(seat), { type: 'revealTrump' }, rng)
      return applyGameAction(room, at(seat), { type: 'play', card: pick(getLegalMoves(g, seat), rng) }, rng)
    }
    case 'roundOver': {
      const seat = seatsOf(g).find((s) => !g.ready.includes(s))!
      return applyGameAction(room, at(seat), { type: 'ready' }, rng)
    }
    default:
      throw new Error(`randomStep: unexpected phase ${g.phase}`)
  }
}

/** Plays random legal moves until the given number of rounds have been recorded. */
export function playRounds(room: Room, rounds: number, rng: Rng, onStep?: (before: Room, after: Room) => void): Room {
  const target = room.history.length + rounds
  let guard = 0
  while (room.history.length < target) {
    const next = randomStep(room, rng)
    onStep?.(room, next)
    room = next
    if (++guard > rounds * 500) throw new Error('playRounds: no progress')
  }
  return room
}
