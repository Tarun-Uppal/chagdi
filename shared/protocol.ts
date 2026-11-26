// HTTP API contract shared by client and server. Every endpoint is a POST
// with a JSON body to /api/<name>.

import type {
  GameAction, PlayerCount, RoomSettings, RoomView, RoundRecord, ScoreReset, TeamId, Variant,
} from './game/index.ts'

export type LobbyAction =
  | { type: 'joinTeam'; team: TeamId | null }
  | { type: 'movePlayer'; playerId: string; team: TeamId | null }
  | { type: 'reorder'; playerId: string; dir: -1 | 1 }
  | { type: 'renameTeam'; team: TeamId; name: string }
  | { type: 'remove'; playerId: string }
  | { type: 'leave' }
  | { type: 'start' }
  /** The host ends the current game: final scores for all, then everyone is back in this room's lobby. */
  | { type: 'endGame' }
  /** Host only, in the lobby or mid-game (applies from the next turn). */
  | { type: 'updateSettings'; settings: Partial<RoomSettings> }
  /** Host only, during a game: both scores back to 0, history kept with a marker. */
  | { type: 'resetScore' }

export type ClientAction = LobbyAction | GameAction

export interface Session { code: string; playerId: string; token: string }

export interface RoomClosed {
  code: string
  /** 'ended' only appears for rooms closed by older versions; rooms now close only by expiring. */
  reason: 'ended' | 'expired'
  teamNames: Record<TeamId, string>
  scores: Record<TeamId, number>
  history: RoundRecord[]
  scoreResets: ScoreReset[]
  players: { username: string; team: TeamId | null; seat: number | null }[]
}

/** What the room looks like to the caller after a request. */
export type Outcome =
  /** `rev` increases with every saved change, so clients can drop stale responses. */
  | { status: 'open'; rev: number; view: RoomView }
  | { status: 'closed'; info: RoomClosed }
  | { status: 'left' }

export interface ApiRequests {
  /** 28 is always 4 players; playerCount only matters for Chagdi. */
  create: { username: string; playerCount?: PlayerCount; variant?: Variant }
  join: { code: string; username: string }
  poll: { code: string; token: string }
  action: { code: string; token: string; action: ClientAction }
}

export type ApiName = keyof ApiRequests

export interface ApiResponses {
  create: { session: Session; outcome: Outcome }
  join: { session: Session; outcome: Outcome }
  poll: { outcome: Outcome }
  action: { outcome: Outcome }
}

export type ApiResult<T> = ({ ok: true } & T) | { ok: false; error: string; code?: string }
