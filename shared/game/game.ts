// Pure round-level game logic. A round is one full deal: deal, bid, play
// every trick, score. Every function takes a GameState and returns a
// new one (the input is never mutated) or throws a GameError for illegal moves.

import {
  type Card, type Rng, type Suit, type TeamId, type Trump,
  createDeck, isSuit, isTrump, otherTeam, rankValue, shuffle, suitOf, teamOfSeat,
} from './cards.ts'
import { type ContractType, type ModeRules, type PlayerCount, RULES, modeRules } from './rules.ts'

export type Phase =
  | 'dealing1' | 'bidding' | 'dealerTrumpMode' | 'halfCourtTrump' | 'halfCourtPlay'
  | 'chooseTrump' | 'dealing2' | 'blindTrumpReveal' | 'fullCourtCall' | 'fullCourtTrump'
  | 'playing' | 'roundOver' | 'paused'

export type BidCall =
  | { seat: number; call: 'bid'; amount: number; forced: boolean }
  | { seat: number; call: 'pass' }
  | { seat: number; call: 'halfCourt' }

export interface Contract {
  type: ContractType
  declarer: number
  team: TeamId
  /** The number bid; null for half court / full court. */
  bid: number | null
  /** True for the dealer's compulsory bid (5, or 7 with 4 players). */
  forced: boolean
}

/**
 * Why the server played a card for someone: 'autoplay' when it was their only
 * legal card, 'timeout' when their turn timer ran out.
 */
export type AutoReason = 'autoplay' | 'timeout'
export interface TrickPlay { seat: number; card: Card; auto?: AutoReason }
export interface CompletedTrick { plays: TrickPlay[]; winner: number }

/** What the server did for a player whose turn timer ran out. */
export type TimeoutMove = 'play' | 'pass' | 'forcedBid' | 'trump' | 'noFullCourt'

export interface RoundResult {
  contractType: ContractType
  declarer: number
  team: TeamId
  bid: number | null
  /** The number bid that a full court replaced (not scored). */
  replacedBid: number | null
  trump: Trump
  blindTrumpCard: Card | null
  tricksWon: Record<TeamId, number>
  made: boolean
  points: number
  /**
   * A number bid that ended before the last trick, because the other team had
   * already won too many tricks for the bid to be made.
   */
  endedEarly: boolean
}

export type GameEvent = { id: number } & (
  | { type: 'bid'; seat: number; amount: number; forced: boolean }
  | { type: 'pass'; seat: number }
  | { type: 'halfCourt'; seat: number }
  | { type: 'trump'; seat: number; contractType: ContractType; trump: Trump; forced: boolean }
  | { type: 'blindTrump'; seat: number }
  | { type: 'blindReveal'; seat: number; card: Card }
  | { type: 'fullCourt'; seat: number }
  | { type: 'noFullCourt'; seat: number }
  | { type: 'trick'; winner: number; plays: TrickPlay[] }
  | { type: 'timeout'; seats: number[]; move: TimeoutMove }
  | { type: 'roundOver'; made: boolean; team: TeamId; points: number; endedEarly: boolean }
)

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type EventInput = DistributiveOmit<GameEvent, 'id'>

export interface GameState {
  /** 6 or 4; fixes every per-mode value (deal sizes, bids, tricks). */
  players: PlayerCount
  phase: Phase
  /** The phase to return to when a pause ends. */
  pausedPhase: Phase | null
  roundNo: number
  dealer: number
  deck: Card[]
  /** Kept in deal order: the first cardsPerDeal cards are the first deal, the rest the second. */
  hands: Card[][]
  bids: BidCall[]
  /** Whose move it is (bidding, trump choice, card play); null when nobody's. */
  currentTurn: number | null
  contract: Contract | null
  trump: Trump | null
  /** True while the trump suit comes from the blind-trump card. */
  blindTrump: boolean
  blindTrumpCard: Card | null
  fullCourtDeclines: number[]
  trick: TrickPlay[]
  tricks: CompletedTrick[]
  tricksWon: Record<TeamId, number>
  result: RoundResult | null
  ready: number[]
  events: GameEvent[]
}

export class GameError extends Error {
  /** Machine-readable reason, e.g. NAME_TAKEN, ROOM_FULL. */
  readonly code: string

  constructor(message: string, code = 'ILLEGAL') {
    super(message)
    this.code = code
  }
}

export const rulesOf = (s: Pick<GameState, 'players'>): ModeRules => modeRules(s.players)
export const nextSeat = (s: Pick<GameState, 'players'>, seat: number) => (seat + 1) % s.players
export const leftOfDealer = (s: Pick<GameState, 'players' | 'dealer'>) => nextSeat(s, s.dealer)

function fail(message: string): never {
  throw new GameError(message)
}

function clone(state: GameState): GameState {
  return structuredClone(state)
}

function emit(s: GameState, event: EventInput) {
  const id = (s.events.at(-1)?.id ?? 0) + 1
  s.events.push({ ...event, id } as GameEvent)
}

function requirePhase(s: GameState, ...phases: Phase[]) {
  if (s.phase === 'paused') fail('The game is paused')
  if (!phases.includes(s.phase)) fail('That move is not allowed right now')
}

function requireTurn(s: GameState, seat: number) {
  if (s.currentTurn !== seat) fail("It's not your turn")
}

function requireDeclarer(s: GameState, seat: number) {
  if (!s.contract || s.contract.declarer !== seat) fail('Only the declarer can do that')
}

/** Tricks in this round: only the first deal's worth for half court. */
export function totalTricks(s: Pick<GameState, 'contract' | 'players'>): number {
  const m = rulesOf(s)
  switch (s.contract?.type) {
    case 'halfCourt': return m.halfCourtTricks
    case 'fullCourt': return m.fullCourtTricks
    default: return m.tricksPerRound
  }
}

/**
 * In a number-bid round, the number of tricks the non-bidding team must win
 * for the bid to become impossible: tricksPerRound + 1 - bid.
 */
export function defeatThreshold(s: Pick<GameState, 'players'>, bid: number): number {
  return rulesOf(s).tricksPerRound + 1 - bid
}

// ---------------------------------------------------------------- dealing

export function startRound(
  roundNo: number,
  dealer: number,
  rng: Rng = Math.random,
  players: PlayerCount = RULES.defaultPlayers,
): GameState {
  return {
    players,
    phase: 'dealing1',
    pausedPhase: null,
    roundNo,
    dealer,
    deck: shuffle(createDeck(), rng),
    hands: Array.from({ length: players }, () => []),
    bids: [],
    currentTurn: null,
    contract: null,
    trump: null,
    blindTrump: false,
    blindTrumpCard: null,
    fullCourtDeclines: [],
    trick: [],
    tricks: [],
    tricksWon: { A: 0, B: 0 },
    result: null,
    ready: [],
    events: [],
  }
}

/** One pass around the table, cardsPerDeal cards each, starting left of the dealer. */
function dealOnce(s: GameState) {
  const { cardsPerDeal } = rulesOf(s)
  let seat = leftOfDealer(s)
  for (let i = 0; i < s.players; i++) {
    s.hands[seat].push(...s.deck.splice(0, cardsPerDeal))
    seat = nextSeat(s, seat)
  }
}

/** Step 1: the first deal (4 each, or 6 with 4 players), then bidding starts left of the dealer. */
export function dealInitial(state: GameState): GameState {
  requirePhase(state, 'dealing1')
  const s = clone(state)
  dealOnce(s)
  s.phase = 'bidding'
  s.currentTurn = leftOfDealer(s)
  return s
}

/** Step 3: the second deal, the same number of cards again. */
export function dealRest(state: GameState): GameState {
  requirePhase(state, 'dealing2')
  const s = clone(state)
  dealOnce(s)
  s.phase = s.blindTrump ? 'blindTrumpReveal' : 'fullCourtCall'
  return s
}

// ---------------------------------------------------------------- bidding

export function highestBid(s: Pick<GameState, 'bids'>): Extract<BidCall, { call: 'bid' }> | null {
  let best: Extract<BidCall, { call: 'bid' }> | null = null
  for (const b of s.bids) if (b.call === 'bid' && (!best || b.amount > best.amount)) best = b
  return best
}

/** True when it's the dealer's turn and every player before them passed. */
export function isForcedDealerTurn(s: GameState): boolean {
  return s.phase === 'bidding' && s.currentTurn === s.dealer &&
    s.bids.length === s.players - 1 && s.bids.every((b) => b.call === 'pass')
}

/** The number bids the current bidder may make. */
export function validBidAmounts(s: GameState): number[] {
  if (s.phase !== 'bidding') return []
  const { minBid, maxBid, forcedBid } = rulesOf(s)
  if (isForcedDealerTurn(s)) return [forcedBid]
  const floor = (highestBid(s)?.amount ?? minBid - 1) + 1
  const out: number[] = []
  for (let n = Math.max(floor, minBid); n <= maxBid; n++) out.push(n)
  return out
}

function finishBiddingTurn(s: GameState, seat: number) {
  if (seat !== s.dealer) {
    s.currentTurn = nextSeat(s, seat)
    return
  }
  // The dealer bids last; bidding goes around once only.
  const high = highestBid(s)
  if (!high) fail('Bidding ended without a bid') // unreachable: the dealer can't pass when everyone passed
  s.contract = { type: 'bid', declarer: high.seat, team: teamOfSeat(high.seat), bid: high.amount, forced: high.forced }
  s.currentTurn = high.seat
  s.phase = high.forced ? 'dealerTrumpMode' : 'chooseTrump'
}

export function placeBid(state: GameState, seat: number, amount: number): GameState {
  requirePhase(state, 'bidding')
  requireTurn(state, seat)
  const { minBid, maxBid, forcedBid } = rulesOf(state)
  if (!Number.isInteger(amount) || amount < minBid || amount > maxBid) {
    fail(`Bids must be between ${minBid} and ${maxBid}`)
  }
  const forced = isForcedDealerTurn(state)
  if (forced && amount !== forcedBid) fail(`Everyone passed: you must bid ${forcedBid} or call Half court`)
  const high = highestBid(state)
  if (high && amount <= high.amount) fail(`You must bid higher than ${high.amount}`)
  const s = clone(state)
  s.bids.push({ seat, call: 'bid', amount, forced })
  emit(s, { type: 'bid', seat, amount, forced })
  finishBiddingTurn(s, seat)
  return s
}

export function pass(state: GameState, seat: number): GameState {
  requirePhase(state, 'bidding')
  requireTurn(state, seat)
  if (isForcedDealerTurn(state)) fail(`Everyone passed: the dealer must bid ${rulesOf(state).forcedBid} or call Half court`)
  const s = clone(state)
  s.bids.push({ seat, call: 'pass' })
  emit(s, { type: 'pass', seat })
  finishBiddingTurn(s, seat)
  return s
}

/** Half court outranks any number bid and ends bidding immediately. */
export function callHalfCourt(state: GameState, seat: number): GameState {
  requirePhase(state, 'bidding')
  requireTurn(state, seat)
  const s = clone(state)
  s.bids.push({ seat, call: 'halfCourt' })
  s.contract = { type: 'halfCourt', declarer: seat, team: teamOfSeat(seat), bid: null, forced: false }
  s.currentTurn = seat
  s.phase = 'halfCourtTrump'
  emit(s, { type: 'halfCourt', seat })
  return s
}

// ---------------------------------------------------------------- trump

/**
 * Sets trump for whichever contract is waiting on it:
 * - number bid (incl. the dealer's forced bid via "Choose trump"): a suit
 * - half court / full court: a suit or "none"
 */
export function chooseTrump(state: GameState, seat: number, trump: Trump): GameState {
  requirePhase(state, 'chooseTrump', 'dealerTrumpMode', 'halfCourtTrump', 'fullCourtTrump')
  requireDeclarer(state, seat)
  if (!isTrump(trump)) fail('Unknown trump')
  const s = clone(state)
  const contract = s.contract!
  switch (s.phase) {
    case 'chooseTrump':
    case 'dealerTrumpMode':
      if (!isSuit(trump)) fail('A number bid needs a trump suit')
      s.trump = trump
      s.phase = 'dealing2'
      s.currentTurn = null
      break
    case 'halfCourtTrump':
      s.trump = trump
      s.phase = 'halfCourtPlay'
      s.currentTurn = seat // the declarer leads
      break
    case 'fullCourtTrump':
      if (trump !== s.trump) s.blindTrump = false
      s.trump = trump
      s.phase = 'playing'
      s.currentTurn = seat // the declarer leads
      break
  }
  emit(s, { type: 'trump', seat, contractType: contract.type, trump, forced: contract.forced })
  return s
}

/** Only for the dealer's forced bid: trump comes from a random second-deal card. */
export function chooseBlindTrump(state: GameState, seat: number): GameState {
  requirePhase(state, 'dealerTrumpMode')
  requireDeclarer(state, seat)
  if (!state.contract?.forced || seat !== state.dealer) fail('Blind trump is only for the dealer\'s forced bid')
  const s = clone(state)
  s.blindTrump = true
  s.phase = 'dealing2'
  s.currentTurn = null
  emit(s, { type: 'blindTrump', seat })
  return s
}

/** The dealer's cards from the second deal (hands are kept in deal order). */
export function secondDealCards(s: GameState, seat: number): Card[] {
  const { cardsPerDeal } = rulesOf(s)
  return s.hands[seat].slice(cardsPerDeal, cardsPerDeal * 2)
}

/** Picks one of the dealer's second-deal cards (4, or 6 with 4 players) at random; its suit becomes trump. */
export function revealBlindTrump(state: GameState, rng: Rng = Math.random): GameState {
  requirePhase(state, 'blindTrumpReveal')
  const s = clone(state)
  const newCards = secondDealCards(s, s.dealer)
  const card = newCards[Math.floor(rng() * newCards.length)]
  s.blindTrumpCard = card
  s.trump = suitOf(card)
  s.phase = 'fullCourtCall'
  emit(s, { type: 'blindReveal', seat: s.dealer, card })
  return s
}

// ---------------------------------------------------------------- full court

/**
 * Any player may call full court after the second deal. Callers are processed
 * in the order the server receives them: the first call moves the phase on,
 * so every later call is rejected.
 */
export function callFullCourt(state: GameState, seat: number): GameState {
  if (state.phase === 'fullCourtTrump' || (state.phase === 'playing' && state.contract?.type === 'fullCourt')) {
    fail('Full court has already been called')
  }
  requirePhase(state, 'fullCourtCall')
  if (state.fullCourtDeclines.includes(seat)) fail('You already said "No full court"')
  const s = clone(state)
  s.contract = { type: 'fullCourt', declarer: seat, team: teamOfSeat(seat), bid: s.contract?.bid ?? null, forced: false }
  s.currentTurn = seat
  s.phase = 'fullCourtTrump'
  emit(s, { type: 'fullCourt', seat })
  return s
}

export function declineFullCourt(state: GameState, seat: number): GameState {
  requirePhase(state, 'fullCourtCall')
  if (state.fullCourtDeclines.includes(seat)) fail('You already answered')
  const s = clone(state)
  s.fullCourtDeclines.push(seat)
  emit(s, { type: 'noFullCourt', seat })
  if (s.fullCourtDeclines.length === s.players) {
    s.phase = 'playing'
    s.currentTurn = leftOfDealer(s)
  }
  return s
}

// ---------------------------------------------------------------- trick play

/**
 * The seats that play cards this round. In a half court the declarer plays
 * alone for their team: their teammates sit out, and each trick is the
 * declarer plus every opponent. Everyone plays in every other contract.
 */
export function playingSeats(s: Pick<GameState, 'players' | 'contract'>): number[] {
  const all = Array.from({ length: s.players }, (_, seat) => seat)
  const c = s.contract
  if (c?.type !== 'halfCourt') return all
  return all.filter((seat) => seat === c.declarer || teamOfSeat(seat) !== c.team)
}

/** The declarer's teammates during a half court; empty otherwise. */
export function sittingOut(s: Pick<GameState, 'players' | 'contract'>): number[] {
  const playing = playingSeats(s)
  return Array.from({ length: s.players }, (_, seat) => seat).filter((seat) => !playing.includes(seat))
}

/** The next seat clockwise that plays cards this round. */
function nextPlayingSeat(s: GameState, seat: number): number {
  const playing = playingSeats(s)
  let next = nextSeat(s, seat)
  while (!playing.includes(next)) next = nextSeat(s, next)
  return next
}

export function getLegalMoves(s: GameState, seat: number): Card[] {
  if ((s.phase !== 'playing' && s.phase !== 'halfCourtPlay') || s.currentTurn !== seat) return []
  const hand = s.hands[seat]
  if (s.trick.length === 0) return hand.slice()
  const led = suitOf(s.trick[0].card)
  const following = hand.filter((c) => suitOf(c) === led)
  return following.length > 0 ? following : hand.slice()
}

/** Highest trump wins; with no trump played (or no trump), the highest card of the suit led. */
export function resolveTrick(plays: readonly TrickPlay[], trump: Trump | null): number {
  if (plays.length === 0) fail('Empty trick')
  const led: Suit = suitOf(plays[0].card)
  const trumps = trump && trump !== 'none' ? plays.filter((p) => suitOf(p.card) === trump) : []
  const contenders = trumps.length > 0 ? trumps : plays.filter((p) => suitOf(p.card) === led)
  return contenders.reduce((best, p) => (rankValue(p.card) > rankValue(best.card) ? p : best)).seat
}

/**
 * True once a number bid can no longer be made: the non-bidding team has won
 * tricksPerRound + 1 - bid tricks (6 players: 9 - bid; 4 players: 13 - bid).
 */
export function bidDefeated(s: GameState): boolean {
  const c = s.contract
  if (!c || c.type !== 'bid' || c.bid === null) return false
  return s.tricksWon[otherTeam(c.team)] >= defeatThreshold(s, c.bid)
}

/** `auto` marks a card the server played for the player (only legal card, or time ran out). */
export function playCard(state: GameState, seat: number, card: Card, auto?: AutoReason): GameState {
  requirePhase(state, 'playing', 'halfCourtPlay')
  if (!playingSeats(state).includes(seat)) fail('Your teammate is playing this half court alone')
  requireTurn(state, seat)
  if (!state.hands[seat].includes(card)) fail("That card isn't in your hand")
  if (!getLegalMoves(state, seat).includes(card)) fail('You must follow the suit led')
  const s = clone(state)
  s.hands[seat] = s.hands[seat].filter((c) => c !== card)
  s.trick.push(auto ? { seat, card, auto } : { seat, card })
  if (s.trick.length < playingSeats(s).length) {
    s.currentTurn = nextPlayingSeat(s, seat)
    return s
  }
  const winner = resolveTrick(s.trick, s.trump)
  s.tricks.push({ plays: s.trick, winner })
  s.tricksWon[teamOfSeat(winner)]++
  emit(s, { type: 'trick', winner, plays: s.trick })
  s.trick = []
  const contract = s.contract!
  // Half court and full court fail on the first trick lost. (In a half court
  // only the declarer plays for their team, so they must win every trick.)
  const lostAllOrNothing = contract.type !== 'bid' && teamOfSeat(winner) !== contract.team
  if (lostAllOrNothing || s.tricks.length === totalTricks(s)) return finishRound(s, false)
  if (bidDefeated(s)) return finishRound(s, true)
  s.currentTurn = winner
  return s
}

// ---------------------------------------------------------------- scoring

export function scoreRound(s: GameState, endedEarly = false): RoundResult {
  const c = s.contract
  if (!c || s.trump === null) fail('No contract to score')
  const tricksWon = { ...s.tricksWon }
  const made = c.type === 'bid'
    ? tricksWon[c.team] >= c.bid!
    : tricksWon[otherTeam(c.team)] === 0 && s.tricks.length === totalTricks(s)
  return {
    contractType: c.type,
    declarer: c.declarer,
    team: c.team,
    bid: c.type === 'bid' ? c.bid : null,
    replacedBid: c.type === 'fullCourt' ? c.bid : null,
    trump: s.trump,
    blindTrumpCard: s.blindTrump ? s.blindTrumpCard : null,
    tricksWon,
    made,
    points: made ? RULES.scores[c.type].made : RULES.scores[c.type].failed,
    endedEarly: endedEarly && !made,
  }
}

function finishRound(s: GameState, endedEarly: boolean): GameState {
  s.result = scoreRound(s, endedEarly)
  s.phase = 'roundOver'
  s.currentTurn = null
  s.ready = []
  const { made, team, points } = s.result
  emit(s, { type: 'roundOver', made, team, points, endedEarly: s.result.endedEarly })
  return s
}

/** Records, for everyone to see, that the server moved for players whose time ran out. */
export function noteTimeout(state: GameState, seats: number[], move: TimeoutMove): GameState {
  const s = clone(state)
  emit(s, { type: 'timeout', seats, move })
  return s
}

export function markReady(state: GameState, seat: number): GameState {
  requirePhase(state, 'roundOver')
  if (state.ready.includes(seat)) return state
  const s = clone(state)
  s.ready.push(seat)
  return s
}

// ---------------------------------------------------------------- pause

export function pauseGame(state: GameState): GameState {
  if (state.phase === 'paused') return state
  return { ...state, phase: 'paused', pausedPhase: state.phase }
}

export function resumeGame(state: GameState): GameState {
  if (state.phase !== 'paused' || !state.pausedPhase) return state
  return { ...state, phase: state.pausedPhase, pausedPhase: null }
}
