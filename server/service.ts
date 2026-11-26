import { randomInt, randomUUID } from 'node:crypto'
import {
  type GameAction, GameError, type Rng, type Room, RULES, addPlayer, applyGameAction, buildRoomView, closeRoom,
  createRoom, endGame, isPlayerCount, isVariant, joinTeam, migrateRoom, movePlayer, removePlayer, renameTeam, reorderPlayer,
  resetScore, runDueSteps, scheduleAuto, setConnected, startGame, updateSettings,
} from '../shared/game/index.ts'
import type { ApiRequests, ApiResponses, ClientAction, LobbyAction, Outcome, RoomClosed, Session } from '../shared/protocol.ts'
import type { LoadedRoom, RoomStore } from './store.ts'

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** Room-level actions (lobby and host controls); everything else is a game move. */
const LOBBY_ACTIONS = new Set<string>([
  'joinTeam', 'movePlayer', 'reorder', 'renameTeam', 'remove', 'leave', 'start', 'endGame', 'updateSettings', 'resetScore',
])
const MAX_ATTEMPTS = 8

const RNG_RANGE = 2 ** 47
export const secureRng: Rng = () => randomInt(0, RNG_RANGE) / RNG_RANGE

export interface ServiceOptions {
  store: RoomStore
  now?: () => number
  rng?: Rng
}

export function closedInfo(room: Room): RoomClosed {
  return {
    code: room.code,
    reason: room.closedReason ?? 'ended',
    teamNames: room.teamNames,
    scores: room.scores,
    history: room.history,
    scoreResets: room.scoreResets,
    players: room.players.map((p) => ({ username: p.username, team: p.team, seat: p.seat })),
  }
}

/**
 * Brings a stored room up to date before anyone looks at it: closes it once
 * expired, marks players connected/disconnected from their last poll (which
 * also pauses/resumes the game and its turn timer), and runs any step that
 * has come due: a deal, the blind trump pick, an autoplay or a turn timeout.
 * Returns the same object when nothing changed, so idle polls don't write.
 */
export function reconcile(room: Room, presence: Record<string, number>, now: number, rng: Rng): Room {
  if (room.status === 'closed') return room
  if (now >= room.expiresAt) return closeRoom(room, 'expired')
  let r = room
  for (const p of room.players) {
    const online = now - (presence[p.token] ?? 0) < RULES.presenceTimeoutMs
    if (online !== p.connected) r = setConnected(r, p.id, online)
  }
  return runDueSteps(r, now, rng)
}

export function createService({ store, now = Date.now, rng = secureRng }: ServiceOptions) {
  const keepUntil = (room: Room, t: number) =>
    room.status === 'closed' ? t + RULES.closedRoomGraceMs : room.expiresAt + RULES.closedRoomGraceMs

  function outcome(room: Room, version: number, playerId: string, t: number): Outcome {
    if (room.status === 'closed') return { status: 'closed', info: closedInfo(room) }
    return { status: 'open', rev: version, view: buildRoomView(room, playerId, t) }
  }

  function cleanCode(code: unknown): string {
    if (typeof code !== 'string' || code.trim() === '') throw new GameError('Enter a room code', 'NOT_FOUND')
    return code.trim().toUpperCase()
  }

  /** Loads a room, upgrading one saved by an older version (`migrated` says it needs saving). */
  async function loadOrFail(code: string, seen?: { token: string; now: number }): Promise<LoadedRoom & { migrated: boolean }> {
    const loaded = await store.load(code, seen)
    if (!loaded) throw new GameError('Room not found. Check the code and try again.', 'NOT_FOUND')
    const room = migrateRoom(loaded.room)
    return { ...loaded, room, migrated: room !== loaded.room }
  }

  /**
   * Load → reconcile → change → compare-and-set, retrying on conflict. This is
   * what makes simultaneous requests safe: if two players call Full court at
   * once, one save wins; the other reloads, sees the call already made, and is
   * rejected by the game rules.
   */
  async function update(
    code: string,
    token: string,
    change?: (room: Room, playerId: string, now: number) => Room | 'left',
  ): Promise<Outcome> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const t = now()
      const loaded = await loadOrFail(code, { token, now: t })
      const player = loaded.room.players.find((p) => p.token === token)
      if (!player) throw new GameError('You are no longer in this room', 'GONE')
      let next = reconcile(loaded.room, loaded.presence, t, rng)
      if (change && next.status !== 'closed') {
        const changed = change(next, player.id, t)
        if (changed === 'left') {
          const after = removePlayer(next, player.id, player.id)
          // An empty room is deleted straight away.
          const until = after.players.length === 0 ? t : keepUntil(after, t)
          if (await store.save(after, loaded.version, until)) return { status: 'left' }
          continue
        }
        next = scheduleAuto(changed, t)
      }
      if (next === loaded.room && !loaded.migrated) return outcome(next, loaded.version, player.id, t)
      if (await store.save(next, loaded.version, keepUntil(next, t))) return outcome(next, loaded.version + 1, player.id, t)
    }
    throw new GameError('The table is busy. Please try again.', 'BUSY')
  }

  function applyLobbyAction(room: Room, playerId: string, action: LobbyAction, t: number): Room | 'left' {
    switch (action.type) {
      case 'joinTeam': return joinTeam(room, playerId, action.team ?? null)
      case 'movePlayer': return movePlayer(room, playerId, String(action.playerId), action.team ?? null)
      case 'reorder': return reorderPlayer(room, playerId, String(action.playerId), action.dir === -1 ? -1 : 1)
      case 'renameTeam': return renameTeam(room, playerId, action.team, String(action.name ?? ''))
      case 'remove':
        if (action.playerId === playerId) return 'left'
        return removePlayer(room, playerId, String(action.playerId))
      case 'leave': return 'left'
      case 'start': return startGame(room, playerId, rng)
      case 'endGame':
        if (room.hostId !== playerId) throw new GameError('Only the host can end the game', 'NOT_HOST')
        return endGame(room, playerId, t)
      case 'updateSettings': {
        const s = action.settings ?? {}
        return updateSettings(room, playerId, { turnTimerEnabled: s.turnTimerEnabled, turnTimeoutSeconds: s.turnTimeoutSeconds }, t)
      }
      case 'resetScore': return resetScore(room, playerId, t)
    }
  }

  return {
    async create(req: ApiRequests['create']): Promise<ApiResponses['create']> {
      const host = { id: randomUUID(), token: randomUUID(), username: String(req?.username ?? '') }
      const playerCount = req?.playerCount ?? RULES.defaultPlayers
      if (!isPlayerCount(playerCount)) throw new GameError('A room is for 4 or 6 players', 'BAD_MODE')
      const variant = req?.variant ?? RULES.defaultVariant
      if (!isVariant(variant)) throw new GameError('Unknown game', 'BAD_MODE')
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        let code = ''
        for (let i = 0; i < RULES.roomCodeLength; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]
        const t = now()
        const room = createRoom(code, host, t, playerCount, variant) // validates the username
        if (!(await store.save(room, 0, keepUntil(room, t)))) continue // code taken; try another
        await store.touch(code, host.token, t)
        const session: Session = { code, playerId: host.id, token: host.token }
        return { session, outcome: outcome(room, 1, host.id, t) }
      }
      throw new GameError('Could not create a room. Please try again.', 'BUSY')
    },

    async join(req: ApiRequests['join']): Promise<ApiResponses['join']> {
      const code = cleanCode(req?.code)
      const p = { id: randomUUID(), token: randomUUID(), username: String(req?.username ?? '') }
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        const t = now()
        const loaded = await loadOrFail(code)
        const current = reconcile(loaded.room, loaded.presence, t, rng)
        if (current.status === 'closed') throw new GameError('This room has closed', 'CLOSED')
        const next = addPlayer(current, p)
        if (!(await store.save(next, loaded.version, keepUntil(next, t)))) continue
        await store.touch(code, p.token, t)
        return { session: { code, playerId: p.id, token: p.token }, outcome: outcome(next, loaded.version + 1, p.id, t) }
      }
      throw new GameError('The room is busy. Please try again.', 'BUSY')
    },

    /** Called about once a second by every client; also how players rejoin after a refresh. */
    async poll(req: ApiRequests['poll']): Promise<ApiResponses['poll']> {
      return { outcome: await update(cleanCode(req?.code), String(req?.token ?? '')) }
    },

    async action(req: ApiRequests['action']): Promise<ApiResponses['action']> {
      const action = req?.action as ClientAction | undefined
      if (!action || typeof action !== 'object') throw new GameError('Unknown action')
      const result = await update(cleanCode(req?.code), String(req?.token ?? ''), (room, playerId, t) =>
        LOBBY_ACTIONS.has(action.type)
          ? applyLobbyAction(room, playerId, action as LobbyAction, t)
          : applyGameAction(room, playerId, action as GameAction, rng))
      return { outcome: result }
    },
  }
}

export type ChagdiService = ReturnType<typeof createService>
