// Pure room-level logic: lobby, teams, seats, and stitching rounds together
// into a game with team scores. Functions return a new Room.

import { type Card, type Rng, SUITS, type TeamId, type Trump, isCard, isTrump, suitOf } from './cards.ts'
import {
  type GameState, GameError, type KqDeclaration, type Phase, callFullCourt, callHalfCourt, canRevealTrump, chooseBlindTrump, chooseTrump,
  dealInitial, dealRest, declareKQ, declineFullCourt, getLegalMoves, is28, isForcedDealerTurn, keepTrump, markReady,
  noteTimeout, pass, placeBid, playCard, resumeGame, revealBlindTrump, revealTrump, rulesOf, startRound,
} from './game.ts'
import {
  type ContractType, type PlayerCount, RULES, TWENTY_EIGHT, type Variant, isPlayerCount, isVariant, modeRules,
} from './rules.ts'

/** Bumped whenever the stored Room shape changes; see migrate.ts. */
export const ROOM_SCHEMA = 4

export interface Player {
  id: string
  /** Secret used to rejoin the same seat after a refresh or disconnect. */
  token: string
  username: string
  team: TeamId | null
  seat: number | null
  connected: boolean
}

export interface RoundRecord {
  roundNo: number
  dealer: number
  contractType: ContractType
  declarer: number
  team: TeamId
  bid: number | null
  replacedBid: number | null
  trump: Trump
  blindTrumpCard: Card | null
  tricksWon: Record<TeamId, number>
  made: boolean
  points: number
  /** The round stopped early because the bid could no longer be made. */
  endedEarly: boolean
  /** 28 only: card points each team collected, the points target, and any K-Q. */
  cardPoints: Record<TeamId, number> | null
  target: number | null
  kq: KqDeclaration | null
  /** Running team totals after this round. */
  totals: Record<TeamId, number>
}

/** The final score of the previous game, shown in the lobby. */
export interface LastGame {
  teamNames: Record<TeamId, string>
  scores: Record<TeamId, number>
  rounds: number
  endedAt: number
}

/** Room settings the host can change in the lobby or during a game. */
export interface RoomSettings {
  /** Off by default: with it off, nobody is ever moved for on a timeout. */
  turnTimerEnabled: boolean
  /** One of RULES.turnTimeoutOptions. */
  turnTimeoutSeconds: number
}

/** A point in the round history where the host set both scores back to 0. */
export interface ScoreReset {
  /** How many rounds had been recorded when the reset happened (the marker goes after them). */
  afterRounds: number
  byName: string
  at: number
}

/** Something the host did that every client announces once. */
export type RoomNotice = { id: number; at: number; byName: string } & (
  | { type: 'timer'; enabled: boolean; seconds: number; wasEnabled: boolean }
  | { type: 'scoreReset' }
)

/**
 * The clock on the current decision. `key` identifies the decision (whose
 * turn, which trick, ...), so the timer restarts whenever the game moves on.
 * While the game is paused, `dueAt` is null and `remainingMs` holds what was left.
 */
export interface TurnTimer {
  key: string
  /**
   * 'turn': a timed decision. 'autoplay': the player has exactly one legal
   * card, played after a short pause. 'untimed': the turn timer was off when
   * this decision began, so nothing happens however long it takes.
   */
  kind: 'turn' | 'autoplay' | 'untimed'
  dueAt: number | null
  remainingMs: number | null
  /** The full length of this clock, for clients to draw progress. */
  totalMs: number
}

export type RoomStatus = 'lobby' | 'playing' | 'closed'

export interface Room {
  schema: number
  code: string
  hostId: string
  createdAt: number
  expiresAt: number
  status: RoomStatus
  /** 6 (3 vs 3) or 4 (2 vs 2), chosen by the host when creating the room. */
  playerCount: PlayerCount
  /** Chagdi, or 28 (always 4 players). Chosen by the host when creating the room. */
  variant: Variant
  teamNames: Record<TeamId, string>
  /** Array order is join order; within a team it is also the seat order. */
  players: Player[]
  scores: Record<TeamId, number>
  history: RoundRecord[]
  game: GameState | null
  /** When the next server-driven step (a deal or the blind trump pick) is due. */
  autoDueAt: number | null
  turnTimer: TurnTimer | null
  settings: RoomSettings
  /** Score resets in the current game, shown as markers in the round history. */
  scoreResets: ScoreReset[]
  /** The latest host announcements, newest last. */
  notices: RoomNotice[]
  lastGame: LastGame | null
  closedReason: 'ended' | 'expired' | null
}

export type GameAction =
  | { type: 'bid'; amount: number }
  | { type: 'pass' }
  | { type: 'halfCourt' }
  /** In 28, a suit trump or no trump. */
  | { type: 'chooseTrump'; trump: Trump | 'blind'; card?: Card; cardIndex?: number }
  /** 28: the full court declarer keeps the current hidden trump. */
  | { type: 'keepTrump' }
  /** 28: ask for the hidden trump when you can't follow suit. */
  | { type: 'revealTrump' }
  /** 28: show the King and Queen of trump together. */
  | { type: 'declareKQ' }
  | { type: 'blindTrump'; cardIndex?: number }
  | { type: 'fullCourt' }
  | { type: 'noFullCourt' }
  | { type: 'play'; card: Card }
  | { type: 'ready' }

function fail(message: string, code?: string): never {
  throw new GameError(message, code)
}

function clone(room: Room): Room {
  return structuredClone(room)
}

function findPlayer(room: Room, playerId: string): Player {
  return room.players.find((p) => p.id === playerId) ?? fail('Player not found', 'NOT_FOUND')
}

function requireHost(room: Room, actorId: string) {
  if (room.hostId !== actorId) fail('Only the host can do that', 'NOT_HOST')
}

function requireLobby(room: Room) {
  if (room.status !== 'lobby') fail('Teams are locked once the game starts', 'LOCKED')
}

export function teamMembers<P extends { team: TeamId | null }>(room: { players: readonly P[] }, team: TeamId): P[] {
  return room.players.filter((p) => p.team === team)
}

// ---------------------------------------------------------------- usernames

export function cleanUsername(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : ''
}

/** Returns an error message, or null when the name is acceptable. */
export function usernameError(name: string): string | null {
  const { min, max } = RULES.username
  if (name.length < min || name.length > max) return `Username must be ${min}-${max} characters`
  return null
}

function isNameTaken(room: Room, name: string, exceptId?: string): boolean {
  const n = name.toLowerCase()
  return room.players.some((p) => p.id !== exceptId && p.username.toLowerCase() === n)
}

// ---------------------------------------------------------------- lobby

export const defaultSettings = (): RoomSettings => ({
  turnTimerEnabled: false,
  turnTimeoutSeconds: RULES.turnTimeoutSeconds,
})

function addNotice(r: Room, notice: DistributiveOmit<RoomNotice, 'id'>) {
  const id = (r.notices.at(-1)?.id ?? 0) + 1
  r.notices = [...r.notices, { ...notice, id } as RoomNotice].slice(-RULES.noticesKept)
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

export function createRoom(
  code: string,
  host: Pick<Player, 'id' | 'token' | 'username'>,
  now: number,
  playerCount: PlayerCount = RULES.defaultPlayers,
  variant: Variant = RULES.defaultVariant,
): Room {
  if (!isVariant(variant)) fail('Unknown game', 'BAD_MODE')
  if (variant === 'twentyEight') playerCount = TWENTY_EIGHT.mode.players
  if (!isPlayerCount(playerCount)) fail('A room is for 4 or 6 players', 'BAD_MODE')
  const room: Room = {
    schema: ROOM_SCHEMA,
    code,
    hostId: host.id,
    createdAt: now,
    expiresAt: now + RULES.roomTtlMs,
    status: 'lobby',
    playerCount,
    variant,
    teamNames: { ...RULES.defaultTeamNames },
    players: [],
    scores: { A: 0, B: 0 },
    history: [],
    game: null,
    autoDueAt: null,
    turnTimer: null,
    settings: defaultSettings(),
    scoreResets: [],
    notices: [],
    lastGame: null,
    closedReason: null,
  }
  return addPlayer(room, host)
}

export function addPlayer(room: Room, p: Pick<Player, 'id' | 'token' | 'username'>): Room {
  if (room.status === 'closed') fail('This room has closed', 'CLOSED')
  if (room.players.length >= room.playerCount) fail('Room is full', 'ROOM_FULL')
  if (room.status !== 'lobby') fail('The game has already started', 'STARTED')
  const username = cleanUsername(p.username)
  const err = usernameError(username)
  if (err) fail(err, 'BAD_NAME')
  if (isNameTaken(room, username)) fail(`"${username}" is taken in this room. Pick another name.`, 'NAME_TAKEN')
  const r = clone(room)
  r.players.push({ id: p.id, token: p.token, username, team: null, seat: null, connected: true })
  return r
}

/** A player leaving the lobby, or the host removing someone. */
export function removePlayer(room: Room, actorId: string, targetId: string): Room {
  requireLobby(room)
  if (actorId !== targetId) requireHost(room, actorId)
  findPlayer(room, targetId)
  const r = clone(room)
  r.players = r.players.filter((p) => p.id !== targetId)
  if (r.hostId === targetId && r.players.length > 0) r.hostId = r.players[0].id
  return r
}

function setTeam(r: Room, targetId: string, team: TeamId | null) {
  const idx = r.players.findIndex((p) => p.id === targetId)
  const p = r.players[idx]
  if (p.team === team) return
  if (team && teamMembers(r, team).length >= modeRules(r.playerCount).teamSize) {
    fail(`${r.teamNames[team]} is full`, 'TEAM_FULL')
  }
  // Moving to the end of the list puts them last in their new team's seat order.
  r.players.splice(idx, 1)
  r.players.push({ ...p, team })
}

/** A player picks their own team (or null to go back to Unassigned). */
export function joinTeam(room: Room, playerId: string, team: TeamId | null): Room {
  requireLobby(room)
  findPlayer(room, playerId)
  const r = clone(room)
  setTeam(r, playerId, team)
  return r
}

/** The host moves any player to a team (or Unassigned). */
export function movePlayer(room: Room, actorId: string, targetId: string, team: TeamId | null): Room {
  requireLobby(room)
  requireHost(room, actorId)
  findPlayer(room, targetId)
  const r = clone(room)
  setTeam(r, targetId, team)
  return r
}

/** The host moves a player one seat earlier (-1) or later (+1) within their team. */
export function reorderPlayer(room: Room, actorId: string, targetId: string, dir: -1 | 1): Room {
  requireLobby(room)
  requireHost(room, actorId)
  const target = findPlayer(room, targetId)
  if (!target.team) fail('Only players on a team have a seat order')
  const r = clone(room)
  const order = r.players.map((p, i) => ({ p, i })).filter((x) => x.p.team === target.team)
  const pos = order.findIndex((x) => x.p.id === targetId)
  const swapWith = order[pos + dir]
  if (!swapWith) return room
  const a = order[pos].i
  const b = swapWith.i
  ;[r.players[a], r.players[b]] = [r.players[b], r.players[a]]
  return r
}

export function renameTeam(room: Room, actorId: string, team: TeamId, name: string): Room {
  requireHost(room, actorId)
  if (team !== 'A' && team !== 'B') fail('Unknown team')
  const clean = cleanUsername(name)
  if (clean.length < 1 || clean.length > RULES.teamNameMax) fail(`Team names must be 1-${RULES.teamNameMax} characters`)
  const other = team === 'A' ? 'B' : 'A'
  if (clean.toLowerCase() === room.teamNames[other].toLowerCase()) fail('The two teams need different names')
  const r = clone(room)
  r.teamNames[team] = clean
  return r
}

/** Accepts a Room or a client RoomView. The room must be full with even teams. */
export function canStartGame(
  room: Pick<Room, 'status' | 'teamNames' | 'playerCount'> & { players: readonly { team: TeamId | null }[] },
): { ok: true } | { ok: false; reason: string } {
  if (room.status !== 'lobby') return { ok: false, reason: 'The game has already started' }
  const { players, teamSize } = modeRules(room.playerCount)
  const missing = players - room.players.length
  if (missing > 0) return { ok: false, reason: `Waiting for ${missing} more player${missing === 1 ? '' : 's'}` }
  for (const team of ['A', 'B'] as const) {
    const need = teamSize - teamMembers(room, team).length
    if (need > 0) return { ok: false, reason: `${room.teamNames[team]} needs ${need} more player${need === 1 ? '' : 's'}` }
  }
  return { ok: true }
}

/** Teammates alternate: Team A in the even seats (0, 2, 4) and Team B in the odd ones, each in team order. */
export function assignSeats(players: readonly Player[]): Player[] {
  const next: Record<TeamId, number> = { A: 0, B: 1 }
  return players.map((p) => {
    if (!p.team) fail('Every player needs a team before seats can be assigned')
    const seat = next[p.team]
    next[p.team] += 2
    return { ...p, seat }
  })
}

export function startGame(room: Room, actorId: string, rng: Rng = Math.random): Room {
  requireHost(room, actorId)
  const check = canStartGame(room)
  if (!check.ok) fail(check.reason, 'CANNOT_START')
  const r = clone(room)
  r.players = assignSeats(r.players).sort((a, b) => a.seat! - b.seat!)
  r.status = 'playing'
  r.scores = { A: 0, B: 0 }
  r.history = []
  r.scoreResets = []
  const dealer = Math.floor(rng() * r.playerCount)
  r.game = startRound(1, dealer, rng, r.playerCount, r.variant)
  r.autoDueAt = null
  r.turnTimer = null
  return r
}

/**
 * The host ends the current game. Everyone stays in the room and goes back
 * to the lobby with the same names and teams; the final score is kept as
 * `lastGame` and the scores and round history start again from zero.
 */
export function endGame(room: Room, actorId: string, now: number): Room {
  requireHost(room, actorId)
  if (room.status !== 'playing') fail('There is no game to end')
  const r = clone(room)
  r.lastGame = { teamNames: { ...r.teamNames }, scores: { ...r.scores }, rounds: r.history.length, endedAt: now }
  r.status = 'lobby'
  r.game = null
  r.autoDueAt = null
  r.turnTimer = null
  r.scores = { A: 0, B: 0 }
  r.history = []
  r.scoreResets = []
  // Players stay sorted by seat, so each team keeps its seat order for the next game.
  r.players = r.players.map((p) => ({ ...p, seat: null }))
  return r
}

// ---------------------------------------------------------------- host settings

/**
 * The host turns the turn timer on or off, or changes its length. Allowed in
 * the lobby and during a game; a change made mid-game applies from the next
 * turn, because the current turn keeps the clock it started with.
 */
export function updateSettings(room: Room, actorId: string, patch: Partial<RoomSettings>, now: number): Room {
  requireHost(room, actorId)
  if (room.status === 'closed') fail('This room has closed', 'CLOSED')
  const next = { ...room.settings }
  if (patch.turnTimerEnabled !== undefined) {
    if (typeof patch.turnTimerEnabled !== 'boolean') fail('Turn the timer on or off')
    next.turnTimerEnabled = patch.turnTimerEnabled
  }
  if (patch.turnTimeoutSeconds !== undefined) {
    if (!(RULES.turnTimeoutOptions as readonly number[]).includes(patch.turnTimeoutSeconds)) {
      fail(`The turn timer can be ${RULES.turnTimeoutOptions.join(', ')} seconds`)
    }
    next.turnTimeoutSeconds = patch.turnTimeoutSeconds
  }
  const before = room.settings
  if (next.turnTimerEnabled === before.turnTimerEnabled && next.turnTimeoutSeconds === before.turnTimeoutSeconds) return room
  const r = clone(room)
  r.settings = next
  addNotice(r, { type: 'timer', at: now, byName: findPlayer(r, actorId).username, enabled: next.turnTimerEnabled, seconds: next.turnTimeoutSeconds, wasEnabled: before.turnTimerEnabled })
  return r
}

/**
 * The host sets both team scores back to 0 during a game. The round history
 * is kept, with a marker where the reset happened; a round in progress
 * carries on and is scored onto the fresh totals.
 */
export function resetScore(room: Room, actorId: string, now: number): Room {
  requireHost(room, actorId)
  if (room.status !== 'playing') fail('There is no game score to reset')
  const r = clone(room)
  const byName = findPlayer(r, actorId).username
  r.scores = { A: 0, B: 0 }
  r.scoreResets.push({ afterRounds: r.history.length, byName, at: now })
  addNotice(r, { type: 'scoreReset', at: now, byName })
  return r
}

// ---------------------------------------------------------------- connection / pause

export function disconnectedPlayers(room: Room): Player[] {
  return room.players.filter((p) => !p.connected)
}

export function setConnected(room: Room, playerId: string, connected: boolean): Room {
  const r = clone(room)
  const p = r.players.find((x) => x.id === playerId)
  if (!p) return room
  p.connected = connected
  if (r.status === 'playing' && r.game?.phase === 'paused') {
    r.game = resumeGame(r.game)
  }
  return r
}

// ---------------------------------------------------------------- game actions

export function seatOf(room: Room, playerId: string): number {
  const p = findPlayer(room, playerId)
  if (p.seat === null) fail('You are not seated')
  return p.seat
}

function recordRound(r: Room) {
  const g = r.game!
  const res = g.result!
  r.scores[res.team] += res.points
  r.history.push({
    roundNo: g.roundNo,
    dealer: g.dealer,
    contractType: res.contractType,
    declarer: res.declarer,
    team: res.team,
    bid: res.bid,
    replacedBid: res.replacedBid,
    trump: res.trump,
    blindTrumpCard: res.blindTrumpCard,
    tricksWon: res.tricksWon,
    made: res.made,
    points: res.points,
    endedEarly: res.endedEarly,
    cardPoints: res.cardPoints,
    target: res.target,
    kq: res.kq,
    totals: { ...r.scores },
  })
}

/** Stores the next game state, scoring the round when it just ended and dealing the next once all are ready. */
function commit(room: Room, next: GameState, rng: Rng): Room {
  const prev = room.game!
  const r = clone(room)
  r.game = next
  if (prev.phase !== 'roundOver' && next.phase === 'roundOver') recordRound(r)
  if (next.phase === 'roundOver' && next.ready.length === next.players) {
    r.game = startRound(next.roundNo + 1, (next.dealer + 1) % next.players, rng, next.players, next.variant)
  }
  return r
}

export function applyGameAction(room: Room, playerId: string, action: GameAction, rng: Rng = Math.random): Room {
  if (room.status !== 'playing' || !room.game) fail('The game has not started')
  const seat = seatOf(room, playerId)
  const g = room.game
  let next: GameState
  switch (action?.type) {
    case 'bid': next = placeBid(g, seat, Number(action.amount)); break
    case 'pass': next = pass(g, seat); break
    case 'halfCourt': next = callHalfCourt(g, seat); break
    case 'chooseTrump':
      if ((action.trump as string) === 'blind') {
        next = chooseBlindTrump(g, seat, action.cardIndex, rng)
        break
      }
      if (!isTrump(action.trump)) fail('Unknown trump')
      if (action.card !== undefined && !isCard(action.card)) fail('Unknown card')
      next = chooseTrump(g, seat, action.trump, action.card)
      break
    case 'blindTrump': next = chooseBlindTrump(g, seat, action.cardIndex, rng); break
    case 'fullCourt': next = callFullCourt(g, seat); break
    case 'noFullCourt': next = declineFullCourt(g, seat); break
    case 'play':
      if (!isCard(action.card)) fail('Unknown card')
      next = playCard(g, seat, action.card)
      break
    case 'ready': next = markReady(g, seat); break
    case 'keepTrump': next = keepTrump(g, seat); break
    case 'revealTrump': next = revealTrump(g, seat); break
    case 'declareKQ': next = declareKQ(g, seat); break
    default: fail('Unknown action')
  }
  return commit(room, next, rng)
}

// ---------------------------------------------------------------- server-driven steps

/** How long the current phase lingers before advanceAuto, or null if it waits on players. */
export function autoDelay(room: Room): number | null {
  if (room.status !== 'playing' || !room.game) return null
  switch (room.game.phase) {
    case 'dealing1': return RULES.timing.dealing1Ms
    case 'dealing2': return RULES.timing.dealing2Ms
    case 'blindTrumpReveal': return RULES.timing.blindTrumpRevealMs
    default: return null
  }
}

/** Runs the server-driven steps: the two deals and the blind trump pick. */
export function advanceAuto(room: Room, rng: Rng = Math.random): Room {
  if (!room.game) return room
  const g = room.game
  let next: GameState
  switch (g.phase) {
    case 'dealing1': next = dealInitial(g); break
    case 'dealing2': next = dealRest(g); break
    case 'blindTrumpReveal': next = revealBlindTrump(g, rng); break
    default: return room
  }
  return { ...clone(room), game: next }
}

/** Phases that wait on a player, and so run a turn timer. */
const TIMED_PHASES: readonly Phase[] = [
  'bidding', 'dealerTrumpMode', 'chooseTrump', 'halfCourtTrump', 'fullCourtTrump', 'fullCourtCall', 'playing', 'halfCourtPlay',
]

/** The game as it would be without a pause. */
function unpaused(g: GameState): GameState {
  return g.phase === 'paused' && g.pausedPhase ? { ...g, phase: g.pausedPhase } : g
}

/** Identifies the decision the table is waiting on, or null if it waits on nobody. */
export function turnKey(game: GameState): string | null {
  const g = unpaused(game)
  if (!TIMED_PHASES.includes(g.phase)) return null
  // Everyone answers the full court call at once, on one shared clock.
  if (g.phase === 'fullCourtCall') return `${g.roundNo}:fullCourtCall`
  return [g.roundNo, g.phase, g.currentTurn, g.bids.length, g.tricks.length, g.trick.length].join(':')
}

/** The seats the turn timer is running for. */
export function timedSeats(game: GameState): number[] {
  const g = unpaused(game)
  if (!TIMED_PHASES.includes(g.phase)) return []
  if (g.phase === 'fullCourtCall') {
    return Array.from({ length: g.players }, (_, s) => s).filter((s) => !g.fullCourtDeclines.includes(s))
  }
  if (g.phase === 'bidding' || g.phase === 'playing' || g.phase === 'halfCourtPlay') return g.currentTurn === null ? [] : [g.currentTurn]
  return g.contract ? [g.contract.declarer] : []
}

/**
 * The one card the current player can play, if they have exactly one legal
 * card. Not in 28 while they could still ask for the hidden trump: that is a
 * real choice, so the move is left to them.
 */
export function onlyLegalCard(game: GameState): Card | null {
  const g = unpaused(game)
  if (g.currentTurn === null) return null
  if (canRevealTrump(g, g.currentTurn)) return null
  const legal = getLegalMoves(g, g.currentTurn)
  return legal.length === 1 ? legal[0] : null
}

/** A new clock for the decision `key`, following the room's timer setting at this moment. */
function newTimer(room: Room, g: GameState, key: string, now: number): TurnTimer {
  const isLeadingAfterTrick = g.trick.length === 0 && g.tricks.length > 0
  const pauseMs = RULES.timing.trickPauseMs
  const trickLeadDelay = isLeadingAfterTrick ? pauseMs : 0
  if (onlyLegalCard(g) !== null) {
    // Autoplay works whether or not the turn timer is on.
    const delay = trickLeadDelay + RULES.autoplayDelayMs
    return { key, kind: 'autoplay', dueAt: now + delay, remainingMs: null, totalMs: delay }
  }
  const totalMs = room.settings.turnTimeoutSeconds * 1000
  if (!room.settings.turnTimerEnabled) return { key, kind: 'untimed', dueAt: null, remainingMs: null, totalMs }
  return { key, kind: 'turn', dueAt: now + trickLeadDelay + totalMs, remainingMs: null, totalMs }
}

function scheduleTurn(room: Room, now: number): TurnTimer | null {
  const g = room.game
  const key = room.status === 'playing' && g ? turnKey(g) : null
  if (!g || key === null) return null
  let t = room.turnTimer
  // A settings change never touches the current decision's clock: only a new decision gets a new one.
  if (!t || t.key !== key) t = newTimer(room, g, key, now)
  if (t.kind === 'untimed') return t
  const paused = g.phase === 'paused'
  if (paused && t.dueAt !== null) {
    t = { ...t, dueAt: null, remainingMs: Math.max(0, t.dueAt - now) }
  } else if (!paused && t.dueAt === null) {
    const floor = t.kind === 'turn' ? RULES.resumeGraceMs : 0
    t = { ...t, dueAt: now + Math.max(t.remainingMs ?? 0, floor), remainingMs: null }
  }
  return t
}

const sameTimer = (a: TurnTimer | null, b: TurnTimer | null) =>
  a === b || (a !== null && b !== null && a.key === b.key && a.kind === b.kind && a.dueAt === b.dueAt &&
    a.remainingMs === b.remainingMs && a.totalMs === b.totalMs)

/**
 * Sets or clears autoDueAt (deals, blind trump) and the turn timer to match
 * the current state. Returns the same object if nothing changed.
 */
export function scheduleAuto(room: Room, now: number): Room {
  const delay = autoDelay(room)
  const due = delay === null ? null : room.autoDueAt ?? now + delay
  const timer = scheduleTurn(room, now)
  if (due === room.autoDueAt && sameTimer(timer, room.turnTimer)) return room
  return { ...room, autoDueAt: due, turnTimer: timer }
}

function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)]
}

/**
 * The move the server makes when a turn timer runs out:
 * - card play: a random legal card (or the only legal card, for autoplay)
 * - bidding: pass; the forced dealer bids the minimum with blind trump
 * - any trump choice: a random suit
 * - full court call: "No full court" for everyone who hasn't answered
 */
export function timeoutMove(g: GameState, kind: 'turn' | 'autoplay', rng: Rng = Math.random): GameState {
  switch (g.phase) {
    case 'playing':
    case 'halfCourtPlay': {
      const seat = g.currentTurn!
      const only = onlyLegalCard(g)
      if (kind === 'autoplay' && only) return playCard(g, seat, only, 'autoplay')
      return playCard(noteTimeout(g, [seat], 'play'), seat, pick(getLegalMoves(g, seat), rng), 'timeout')
    }
    case 'bidding': {
      const seat = g.currentTurn!
      if (!isForcedDealerTurn(g)) return pass(noteTimeout(g, [seat], 'pass'), seat)
      const bid = placeBid(noteTimeout(g, [seat], 'forcedBid'), seat, rulesOf(g).forcedBid)
      // 28 has no blind trump: the dealer then picks a hidden trump (on its own clock).
      return is28(g) ? bid : chooseBlindTrump(bid, seat)
    }
    case 'dealerTrumpMode':
    case 'chooseTrump':
    case 'halfCourtTrump':
    case 'fullCourtTrump': {
      const seat = g.contract!.declarer
      const noted = noteTimeout(g, [seat], 'trump')
      if (!is28(g)) return chooseTrump(noted, seat, pick(SUITS, rng))
      // 28: a full court declarer keeps the hidden trump; otherwise picks a suit.
      if (g.phase === 'fullCourtTrump') return keepTrump(noted, seat)
      const card = pick(g.hands[seat], rng)
      return chooseTrump(noted, seat, suitOf(card))
    }
    case 'fullCourtCall': {
      const seats = timedSeats(g)
      let s = noteTimeout(g, seats, 'noFullCourt')
      for (const seat of seats) s = declineFullCourt(s, seat)
      return s
    }
    default:
      fail('Nothing is waiting on a player')
  }
}

/**
 * There are no timers in a serverless deployment, so the server calls this on
 * every request: it runs each automatic step that has come due (deals, the
 * blind trump pick, autoplay and turn timeouts). Returns the same object if
 * nothing changed.
 */
export function runDueSteps(room: Room, now: number, rng: Rng = Math.random): Room {
  let r = scheduleAuto(room, now)
  for (let guard = 0; guard < 100; guard++) {
    if (r.autoDueAt !== null && r.autoDueAt <= now) {
      r = scheduleAuto({ ...advanceAuto(r, rng), autoDueAt: null }, now)
    } else if (r.game && r.turnTimer && r.turnTimer.kind !== 'untimed' && r.turnTimer.dueAt !== null && r.turnTimer.dueAt <= now) {
      const next = commit(r, timeoutMove(r.game, r.turnTimer.kind, rng), rng)
      r = scheduleAuto({ ...next, turnTimer: null }, now)
    } else {
      break
    }
  }
  return r
}

export function closeRoom(room: Room, reason: 'ended' | 'expired'): Room {
  return { ...clone(room), status: 'closed', closedReason: reason, autoDueAt: null, turnTimer: null }
}
