// What one player is allowed to see. The server sends only this, never the
// full Room: other players' hands and the undealt deck stay on the server.

import type { Card, TeamId } from './cards.ts'
import {
  type BidCall, type CompletedTrick, type Contract, type GameEvent, type GameState, type HandResult,
  type Phase, type TrickPlay, getLegalMoves, highestBid, isForcedDealerTurn, totalTricks, validBidAmounts,
} from './game.ts'
import type { HandRecord, Room, RoomStatus } from './room.ts'

export interface PublicPlayer {
  id: string
  username: string
  team: TeamId | null
  seat: number | null
  connected: boolean
}

export interface GameView {
  phase: Phase
  /** The underlying phase while paused (otherwise equals phase). */
  activePhase: Phase
  handNo: number
  dealer: number
  mySeat: number
  /** My cards, in deal order (indexes 4-7 came in the second deal). */
  myHand: Card[]
  handCounts: number[]
  bids: BidCall[]
  currentTurn: number | null
  highestBid: number | null
  forcedDealerTurn: boolean
  validBids: number[]
  contract: Contract | null
  trump: GameState['trump']
  blindTrump: boolean
  /** Public once revealed: the only card of another player anyone may see in a hand. */
  blindTrumpCard: Card | null
  blindTrumpCardInHand: boolean
  fullCourtDeclines: number[]
  trick: TrickPlay[]
  lastTrick: CompletedTrick | null
  tricksPlayed: number
  totalTricks: number
  tricksWon: Record<TeamId, number>
  legalMoves: Card[]
  result: HandResult | null
  ready: number[]
  events: GameEvent[]
}

export interface RoomView {
  code: string
  hostId: string
  you: string
  createdAt: number
  expiresAt: number
  serverNow: number
  status: RoomStatus
  teamNames: Record<TeamId, string>
  players: PublicPlayer[]
  scores: Record<TeamId, number>
  history: HandRecord[]
  game: GameView | null
}

export function buildGameView(g: GameState, mySeat: number): GameView {
  const active = g.phase === 'paused' ? g.pausedPhase ?? g.phase : g.phase
  const unpaused: GameState = { ...g, phase: active }
  const bidding = active === 'bidding' && g.currentTurn === mySeat
  return {
    phase: g.phase,
    activePhase: active,
    handNo: g.handNo,
    dealer: g.dealer,
    mySeat,
    myHand: g.hands[mySeat].slice(),
    handCounts: g.hands.map((h) => h.length),
    bids: g.bids,
    currentTurn: g.currentTurn,
    highestBid: highestBid(g)?.amount ?? null,
    forcedDealerTurn: isForcedDealerTurn(unpaused),
    validBids: bidding ? validBidAmounts(unpaused) : [],
    contract: g.contract,
    trump: g.trump,
    blindTrump: g.blindTrump,
    blindTrumpCard: g.blindTrumpCard,
    blindTrumpCardInHand: g.blindTrumpCard !== null && g.hands[g.dealer].includes(g.blindTrumpCard),
    fullCourtDeclines: g.fullCourtDeclines,
    trick: g.trick,
    lastTrick: g.tricks.at(-1) ?? null,
    tricksPlayed: g.tricks.length,
    totalTricks: totalTricks(g),
    tricksWon: g.tricksWon,
    legalMoves: g.phase === 'paused' ? [] : getLegalMoves(g, mySeat),
    result: g.result,
    ready: g.ready,
    events: g.events.slice(-40),
  }
}

export function buildRoomView(room: Room, playerId: string, now: number): RoomView {
  const me = room.players.find((p) => p.id === playerId)
  return {
    code: room.code,
    hostId: room.hostId,
    you: playerId,
    createdAt: room.createdAt,
    expiresAt: room.expiresAt,
    serverNow: now,
    status: room.status,
    teamNames: room.teamNames,
    players: room.players.map(({ id, username, team, seat, connected }) => ({ id, username, team, seat, connected })),
    scores: room.scores,
    history: room.history,
    game: room.game && me?.seat != null ? buildGameView(room.game, me.seat) : null,
  }
}
