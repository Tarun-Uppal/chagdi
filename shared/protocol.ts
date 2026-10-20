// HTTP API contract shared by client and server. Every endpoint is a POST
// with a JSON body to /api/<name>.

import type { GameAction, HandRecord, RoomView, TeamId } from './game/index.ts'

export type LobbyAction =
  | { type: 'joinTeam'; team: TeamId | null }
  | { type: 'movePlayer'; playerId: string; team: TeamId | null }
  | { type: 'reorder'; playerId: string; dir: -1 | 1 }
  | { type: 'renameTeam'; team: TeamId; name: string }
  | { type: 'remove'; playerId: string }
  | { type: 'leave' }
  | { type: 'start' }
  | { type: 'endRoom' }

export type ClientAction = LobbyAction | GameAction

export interface Session { code: string; playerId: string; token: string }

export interface RoomClosed {
  code: string
  reason: 'ended' | 'expired'
  teamNames: Record<TeamId, string>
  scores: Record<TeamId, number>
  history: HandRecord[]
  players: { username: string; team: TeamId | null; seat: number | null }[]
}

/** What the room looks like to the caller after a request. */
export type Outcome =
  /** `rev` increases with every saved change, so clients can drop stale responses. */
  | { status: 'open'; rev: number; view: RoomView }
  | { status: 'closed'; info: RoomClosed }
  | { status: 'left' }

export interface ApiRequests {
  create: { username: string }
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
