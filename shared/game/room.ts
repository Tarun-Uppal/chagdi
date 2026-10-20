// Pure room-level logic: lobby, teams, seats, and stitching hands together
// into a never-ending game with team scores. Functions return a new Room.

import { type Card, type Rng, type TeamId, type Trump, isCard, isTrump } from './cards.ts'
import {
  type GameState, GameError, callFullCourt, callHalfCourt, chooseBlindTrump, chooseTrump,
  dealInitial, dealRest, declineFullCourt, markReady, pass, pauseGame, placeBid, playCard,
  resumeGame, revealBlindTrump, startHand,
} from './game.ts'
import { type ContractType, RULES } from './rules.ts'

export interface Player {
  id: string
  /** Secret used to rejoin the same seat after a refresh or disconnect. */
  token: string
  username: string
  team: TeamId | null
  seat: number | null
  connected: boolean
}

export interface HandRecord {
  handNo: number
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
  /** Running team totals after this hand. */
  totals: Record<TeamId, number>
}

export type RoomStatus = 'lobby' | 'playing' | 'closed'

export interface Room {
  code: string
  hostId: string
  createdAt: number
  expiresAt: number
  status: RoomStatus
  teamNames: Record<TeamId, string>
  /** Array order is join order; within a team it is also the seat order. */
  players: Player[]
  scores: Record<TeamId, number>
  history: HandRecord[]
  game: GameState | null
  /** When the next server-driven step (a deal or the blind trump pick) is due. */
  autoDueAt: number | null
  closedReason: 'ended' | 'expired' | null
}

export type GameAction =
  | { type: 'bid'; amount: number }
  | { type: 'pass' }
  | { type: 'halfCourt' }
  | { type: 'chooseTrump'; trump: Trump }
  | { type: 'blindTrump' }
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

export function createRoom(
  code: string,
  host: Pick<Player, 'id' | 'token' | 'username'>,
  now: number,
): Room {
  const room: Room = {
    code,
    hostId: host.id,
    createdAt: now,
    expiresAt: now + RULES.roomTtlMs,
    status: 'lobby',
    teamNames: { ...RULES.defaultTeamNames },
    players: [],
    scores: { A: 0, B: 0 },
    history: [],
    game: null,
    autoDueAt: null,
    closedReason: null,
  }
  return addPlayer(room, host)
}

export function addPlayer(room: Room, p: Pick<Player, 'id' | 'token' | 'username'>): Room {
  if (room.status === 'closed') fail('This room has closed', 'CLOSED')
  if (room.players.length >= RULES.players) fail('Room is full', 'ROOM_FULL')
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
  if (team && teamMembers(r, team).length >= RULES.teamSize) fail(`${r.teamNames[team]} is full`, 'TEAM_FULL')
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

/** Accepts a Room or a client RoomView. */
export function canStartGame(
  room: Pick<Room, 'status' | 'teamNames'> & { players: readonly { team: TeamId | null }[] },
): { ok: true } | { ok: false; reason: string } {
  if (room.status !== 'lobby') return { ok: false, reason: 'The game has already started' }
  const missing = RULES.players - room.players.length
  if (missing > 0) return { ok: false, reason: `Waiting for ${missing} more player${missing === 1 ? '' : 's'}` }
  for (const team of ['A', 'B'] as const) {
    const need = RULES.teamSize - teamMembers(room, team).length
    if (need > 0) return { ok: false, reason: `${room.teamNames[team]} needs ${need} more player${need === 1 ? '' : 's'}` }
  }
  return { ok: true }
}

/** Team A sits in seats 0, 2, 4 and Team B in 1, 3, 5, each in their team order. */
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
  const dealer = Math.floor(rng() * RULES.players)
  r.game = startHand(1, dealer, rng)
  return syncPause(r)
}

// ---------------------------------------------------------------- connection / pause

export function disconnectedPlayers(room: Room): Player[] {
  return room.players.filter((p) => !p.connected)
}

/** The game pauses while anyone is disconnected and resumes when all are back. */
function syncPause(r: Room): Room {
  if (r.status !== 'playing' || !r.game) return r
  r.game = disconnectedPlayers(r).length > 0 ? pauseGame(r.game) : resumeGame(r.game)
  return r
}

export function setConnected(room: Room, playerId: string, connected: boolean): Room {
  const r = clone(room)
  const p = r.players.find((x) => x.id === playerId)
  if (!p) return room
  p.connected = connected
  return syncPause(r)
}

// ---------------------------------------------------------------- game actions

export function seatOf(room: Room, playerId: string): number {
  const p = findPlayer(room, playerId)
  if (p.seat === null) fail('You are not seated')
  return p.seat
}

function recordHand(r: Room) {
  const g = r.game!
  const res = g.result!
  r.scores[res.team] += res.points
  r.history.push({
    handNo: g.handNo,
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
    totals: { ...r.scores },
  })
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
      if (!isTrump(action.trump)) fail('Unknown trump')
      next = chooseTrump(g, seat, action.trump)
      break
    case 'blindTrump': next = chooseBlindTrump(g, seat); break
    case 'fullCourt': next = callFullCourt(g, seat); break
    case 'noFullCourt': next = declineFullCourt(g, seat); break
    case 'play':
      if (!isCard(action.card)) fail('Unknown card')
      next = playCard(g, seat, action.card)
      break
    case 'ready': next = markReady(g, seat); break
    default: fail('Unknown action')
  }
  const r = clone(room)
  r.game = next
  if (g.phase !== 'handOver' && next.phase === 'handOver') recordHand(r)
  if (next.phase === 'handOver' && next.ready.length === RULES.players) {
    r.game = startHand(next.handNo + 1, (next.dealer + 1) % RULES.players, rng)
  }
  return r
}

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

/** Sets or clears autoDueAt to match the current phase. Returns the same object if unchanged. */
export function scheduleAuto(room: Room, now: number): Room {
  const delay = autoDelay(room)
  const due = delay === null ? null : room.autoDueAt ?? now + delay
  return due === room.autoDueAt ? room : { ...room, autoDueAt: due }
}

/**
 * There are no timers in a serverless deployment, so the server calls this on
 * every request: it runs each automatic step that has come due. Returns the
 * same object if nothing changed.
 */
export function runDueSteps(room: Room, now: number, rng: Rng = Math.random): Room {
  let r = scheduleAuto(room, now)
  while (r.autoDueAt !== null && r.autoDueAt <= now) {
    r = scheduleAuto({ ...advanceAuto(r, rng), autoDueAt: null }, now)
  }
  return r
}

export function closeRoom(room: Room, reason: 'ended' | 'expired'): Room {
  return { ...clone(room), status: 'closed', closedReason: reason, autoDueAt: null }
}
