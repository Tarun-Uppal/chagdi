// Pure hand-level game logic. Every function takes a GameState and returns a
// new one (the input is never mutated) or throws a GameError for illegal moves.

import {
  type Card, type Rng, type Suit, type TeamId, type Trump,
  createDeck, isSuit, isTrump, otherTeam, rankValue, shuffle, suitOf, teamOfSeat,
} from './cards.ts'
import { type ContractType, RULES } from './rules.ts'

export type Phase =
  | 'dealing1' | 'bidding' | 'dealerTrumpMode' | 'halfCourtTrump' | 'halfCourtPlay'
  | 'chooseTrump' | 'dealing2' | 'blindTrumpReveal' | 'fullCourtCall' | 'fullCourtTrump'
  | 'playing' | 'handOver' | 'paused'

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
  /** True for the dealer's compulsory bid of 5. */
  forced: boolean
}

export interface TrickPlay { seat: number; card: Card }
export interface CompletedTrick { plays: TrickPlay[]; winner: number }

export interface HandResult {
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
  | { type: 'handOver'; made: boolean; team: TeamId; points: number }
)

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type EventInput = DistributiveOmit<GameEvent, 'id'>

export interface GameState {
  phase: Phase
  /** The phase to return to when a pause ends. */
  pausedPhase: Phase | null
  handNo: number
  dealer: number
  deck: Card[]
  /** Kept in deal order: indexes 0-3 are the first deal, 4-7 the second. */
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
  result: HandResult | null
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

const SEATS = RULES.players

export const nextSeat = (seat: number) => (seat + 1) % SEATS
export const leftOfDealer = (s: Pick<GameState, 'dealer'>) => nextSeat(s.dealer)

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

export function totalTricks(s: Pick<GameState, 'contract'>): number {
  return s.contract?.type === 'halfCourt' ? RULES.halfCourtTricks : RULES.tricksPerHand
}

// ---------------------------------------------------------------- dealing

export function startHand(handNo: number, dealer: number, rng: Rng = Math.random): GameState {
  return {
    phase: 'dealing1',
    pausedPhase: null,
    handNo,
    dealer,
    deck: shuffle(createDeck(), rng),
    hands: Array.from({ length: SEATS }, () => []),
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

function dealRound(s: GameState) {
  let seat = leftOfDealer(s)
  for (let i = 0; i < SEATS; i++) {
    s.hands[seat].push(...s.deck.splice(0, RULES.cardsPerDeal))
    seat = nextSeat(seat)
  }
}

/** Step 1: four cards each, then bidding starts left of the dealer. */
export function dealInitial(state: GameState): GameState {
  requirePhase(state, 'dealing1')
  const s = clone(state)
  dealRound(s)
  s.phase = 'bidding'
  s.currentTurn = leftOfDealer(s)
  return s
}

/** Step 3: the remaining four cards each. */
export function dealRest(state: GameState): GameState {
  requirePhase(state, 'dealing2')
  const s = clone(state)
  dealRound(s)
  s.phase = s.blindTrump ? 'blindTrumpReveal' : 'fullCourtCall'
  return s
}

// ---------------------------------------------------------------- bidding

export function highestBid(s: Pick<GameState, 'bids'>): Extract<BidCall, { call: 'bid' }> | null {
  let best: Extract<BidCall, { call: 'bid' }> | null = null
  for (const b of s.bids) if (b.call === 'bid' && (!best || b.amount > best.amount)) best = b
  return best
}

/** True when it's the dealer's turn and all five players before them passed. */
export function isForcedDealerTurn(s: GameState): boolean {
  return s.phase === 'bidding' && s.currentTurn === s.dealer &&
    s.bids.length === SEATS - 1 && s.bids.every((b) => b.call === 'pass')
}

/** The number bids the current bidder may make. */
export function validBidAmounts(s: GameState): number[] {
  if (s.phase !== 'bidding') return []
  if (isForcedDealerTurn(s)) return [RULES.minBid]
  const floor = (highestBid(s)?.amount ?? RULES.minBid - 1) + 1
  const out: number[] = []
  for (let n = Math.max(floor, RULES.minBid); n <= RULES.maxBid; n++) out.push(n)
  return out
}

function finishBiddingTurn(s: GameState, seat: number) {
  if (seat !== s.dealer) {
    s.currentTurn = nextSeat(seat)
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
  if (!Number.isInteger(amount) || amount < RULES.minBid || amount > RULES.maxBid) {
    fail(`Bids must be between ${RULES.minBid} and ${RULES.maxBid}`)
  }
  const forced = isForcedDealerTurn(state)
  if (forced && amount !== RULES.minBid) fail(`Everyone passed: you must bid ${RULES.minBid} or call Half court`)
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
  if (isForcedDealerTurn(state)) fail(`Everyone passed: the dealer must bid ${RULES.minBid} or call Half court`)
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
 * - number bid (incl. the dealer's forced 5 via "Choose trump"): a suit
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

/** Only for the dealer's forced bid of 5: trump comes from a random second-deal card. */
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

/** Picks one of the dealer's four second-deal cards at random; its suit becomes trump. */
export function revealBlindTrump(state: GameState, rng: Rng = Math.random): GameState {
  requirePhase(state, 'blindTrumpReveal')
  const s = clone(state)
  const newCards = s.hands[s.dealer].slice(RULES.cardsPerDeal, RULES.cardsPerDeal * 2)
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
  if (s.fullCourtDeclines.length === SEATS) {
    s.phase = 'playing'
    s.currentTurn = leftOfDealer(s)
  }
  return s
}

// ---------------------------------------------------------------- trick play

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

export function playCard(state: GameState, seat: number, card: Card): GameState {
  requirePhase(state, 'playing', 'halfCourtPlay')
  requireTurn(state, seat)
  if (!state.hands[seat].includes(card)) fail("That card isn't in your hand")
  if (!getLegalMoves(state, seat).includes(card)) fail('You must follow the suit led')
  const s = clone(state)
  s.hands[seat] = s.hands[seat].filter((c) => c !== card)
  s.trick.push({ seat, card })
  if (s.trick.length < SEATS) {
    s.currentTurn = nextSeat(seat)
    return s
  }
  const winner = resolveTrick(s.trick, s.trump)
  s.tricks.push({ plays: s.trick, winner })
  s.tricksWon[teamOfSeat(winner)]++
  emit(s, { type: 'trick', winner, plays: s.trick })
  s.trick = []
  const contract = s.contract!
  const lostAllOrNothing = contract.type !== 'bid' && teamOfSeat(winner) !== contract.team
  if (lostAllOrNothing || s.tricks.length === totalTricks(s)) return finishHand(s)
  s.currentTurn = winner
  return s
}

// ---------------------------------------------------------------- scoring

export function scoreHand(s: GameState): HandResult {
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
  }
}

function finishHand(s: GameState): GameState {
  s.result = scoreHand(s)
  s.phase = 'handOver'
  s.currentTurn = null
  s.ready = []
  emit(s, { type: 'handOver', made: s.result.made, team: s.result.team, points: s.result.points })
  return s
}

export function markReady(state: GameState, seat: number): GameState {
  requirePhase(state, 'handOver')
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
