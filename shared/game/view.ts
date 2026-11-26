// What one player is allowed to see. The server sends only this, never the
// full Room: other players' hands and the undealt deck stay on the server.

import type { Card, Suit, TeamId } from './cards.ts'
import {
  type BidCall, type CompletedTrick, type Contract, type GameEvent, type GameState, type HiddenTrump,
  type KqDeclaration, type Phase, type RoundResult, type TrickPlay, canDeclareKQ, canRevealTrump, getLegalMoves,
  highestBid, is28, isForcedDealerTurn, rulesOf, sittingOut, temporaryTrump, totalTricks, validBidAmounts,
} from './game.ts'
import {
  type LastGame, type Room, type RoomNotice, type RoomSettings, type RoomStatus, type RoundRecord, type ScoreReset,
  type TurnTimer, timedSeats,
} from './room.ts'
import type { ModeRules, PlayerCount, Variant } from './rules.ts'

export interface PublicPlayer {
  id: string
  username: string
  team: TeamId | null
  seat: number | null
  connected: boolean
}

/** The turn countdown, for every client to display. Times are server time (ms). */
export interface TimerView {
  kind: TurnTimer['kind']
  /** Who the clock is running for (several seats during the full court call). */
  seats: number[]
  /** When it runs out; null while the game is paused. */
  dueAt: number | null
  /** Time left, frozen while paused. */
  remainingMs: number | null
  totalMs: number
}

/** 28 only. The hidden trump is described here without giving it away. */
export interface TwentyEightView {
  /** A trump has been chosen and is still face down. */
  trumpHidden: boolean
  /** Who chose the face-down trump (public knowledge). */
  hiddenTrumpOwner: number | null
  /** Only for the player who placed it: what they hid. */
  myHiddenTrump: HiddenTrump | null
  /** I can't follow suit and may ask for the trump now. */
  canRevealTrump: boolean
  /** I asked for trump and must play one. */
  mustTrump: boolean
  canDeclareKQ: boolean
  kq: KqDeclaration | null
  cardPoints: Record<TeamId, number>
  /** The declaring team's points target (null for half court, which counts tricks). */
  target: number | null
}

export interface GameView {
  variant: Variant
  phase: Phase
  /** The underlying phase while paused (otherwise equals phase). */
  activePhase: Phase
  roundNo: number
  dealer: number
  mySeat: number
  /** My cards, in deal order (the first cardsPerDeal came in the first deal). */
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
  /** Public once revealed: the only card of another player anyone may see in a round. */
  blindTrumpCard: Card | null
  blindTrumpCardInHand: boolean
  fullCourtDeclines: number[]
  trick: TrickPlay[]
  lastTrick: CompletedTrick | null
  tricksPlayed: number
  totalTricks: number
  tricksWon: Record<TeamId, number>
  legalMoves: Card[]
  /** The declarer's teammates during a half court: they play no cards this round. */
  sittingOut: number[]
  /** With no trump: the suit led to this trick, which nothing else can beat (null before a lead). */
  temporaryTrump: Suit | null
  /** 28 only (null in Chagdi). */
  twentyEight: TwentyEightView | null
  result: RoundResult | null
  ready: number[]
  events: GameEvent[]
  timer: TimerView | null
}

export interface RoomView {
  code: string
  hostId: string
  you: string
  createdAt: number
  expiresAt: number
  serverNow: number
  status: RoomStatus
  playerCount: PlayerCount
  variant: Variant
  /** The per-mode rule values (deal sizes, bids, tricks) for this room. */
  rules: ModeRules
  teamNames: Record<TeamId, string>
  players: PublicPlayer[]
  scores: Record<TeamId, number>
  history: RoundRecord[]
  scoreResets: ScoreReset[]
  settings: RoomSettings
  notices: RoomNotice[]
  lastGame: LastGame | null
  game: GameView | null
}

function timerView(g: GameState, t: TurnTimer | null): TimerView | null {
  if (!t) return null
  return { kind: t.kind, seats: timedSeats(g), dueAt: t.dueAt, remainingMs: t.remainingMs, totalMs: t.totalMs }
}

export function buildGameView(g: GameState, mySeat: number, timer: TurnTimer | null = null): GameView {
  const active = g.phase === 'paused' ? g.pausedPhase ?? g.phase : g.phase
  const unpaused: GameState = { ...g, phase: active }
  const bidding = active === 'bidding' && g.currentTurn === mySeat
  const h = g.hiddenTrump
  return {
    variant: g.variant,
    phase: g.phase,
    activePhase: active,
    roundNo: g.roundNo,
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
    sittingOut: sittingOut(g),
    temporaryTrump: g.trump === 'none' ? temporaryTrump(g) : null,
    twentyEight: !is28(g) ? null : {
      trumpHidden: h !== null && !g.trumpRevealed,
      hiddenTrumpOwner: h?.owner ?? null,
      myHiddenTrump: h && h.owner === mySeat && !g.trumpRevealed ? h : null,
      canRevealTrump: g.phase !== 'paused' && canRevealTrump(g, mySeat),
      mustTrump: g.mustTrump === mySeat,
      canDeclareKQ: g.phase !== 'paused' && canDeclareKQ(g, mySeat),
      kq: g.kq,
      cardPoints: g.cardPoints,
      target: g.contract?.type === 'halfCourt' ? null : g.target,
    },
    result: g.result,
    ready: g.ready,
    events: g.events.slice(-40),
    timer: timerView(g, timer),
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
    playerCount: room.playerCount,
    variant: room.variant,
    rules: rulesOf({ players: room.playerCount, variant: room.variant }),
    teamNames: room.teamNames,
    players: room.players.map(({ id, username, team, seat, connected }) => ({ id, username, team, seat, connected })),
    scores: room.scores,
    history: room.history,
    scoreResets: room.scoreResets,
    settings: room.settings,
    notices: room.notices,
    lastGame: room.lastGame,
    game: room.game && me?.seat != null ? buildGameView(room.game, me.seat, room.turnTimer) : null,
  }
}
