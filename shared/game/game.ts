// Pure round-level game logic. A round is one full deal: deal, bid, play
// every trick, score. Every function takes a GameState and returns a
// new one (the input is never mutated) or throws a GameError for illegal moves.
//
// Two games share this engine, chosen by GameState.variant:
// - 'chagdi': 6 or 4 players, 48 cards, bids count tricks.
// - 'twentyEight': 4 players, 32 cards, bids count card points (28 in all),
//   open bidding, a hidden trump that is revealed on request, and K-Q.

import {
  type Card, type Rng, type Suit, type TeamId, type Trump,
  createDeck, isSuit, isTrump, otherTeam, rankValue, shuffle, suitOf, teamOfSeat,
} from './cards.ts'
import {
  type ContractType, type ModeRules, type PlayerCount, RULES, TWENTY_EIGHT, type Variant, modeRules,
} from './rules.ts'
import { createDeck28, pointsIn, rankValue28 } from './twentyEight.ts'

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
export interface TrickPlay {
  seat: number
  card: Card
  auto?: AutoReason
  /** 28: played while the trump was still hidden, so it can't count as a trump. */
  beforeReveal?: true
}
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
  /** 28 only: card points each team collected. */
  cardPoints: Record<TeamId, number> | null
  /** 28 only: the points the declaring team needed (after any K-Q change). */
  target: number | null
  /** 28 only: who declared K-Q this round, if anyone. */
  kq: KqDeclaration | null
}

/** 28: the trump the declarer chose, kept face down until someone asks for it. */
export interface HiddenTrump {
  trump: Trump
  /** The face-down card (out of its owner's hand until revealed); null for no trump. */
  card: Card | null
  owner: number
}

export interface KqDeclaration { seat: number; team: TeamId; cards: Card[] }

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
  | { type: 'trumpHidden'; seat: number; contractType: ContractType; kept: boolean }
  | { type: 'trumpReveal'; seat: number; trump: Trump; card: Card | null; asked: boolean }
  | { type: 'kq'; seat: number; team: TeamId; cards: Card[]; target: number }
  | { type: 'roundOver'; made: boolean; team: TeamId; points: number; endedEarly: boolean }
)

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never
type EventInput = DistributiveOmit<GameEvent, 'id'>

export interface GameState {
  variant: Variant
  /** 6 or 4; fixes every per-mode value (deal sizes, bids, tricks). 28 is always 4. */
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
  // ---- 28 only (left at their defaults in Chagdi)
  /** The face-down trump. While it is hidden, `trump` stays null. */
  hiddenTrump: HiddenTrump | null
  trumpRevealed: boolean
  /** The player who just asked for trump, and so must play a trump if they have one. */
  mustTrump: number | null
  cardPoints: Record<TeamId, number>
  /** The declaring team's points target: the bid, moved by K-Q; 28 for full court. */
  target: number | null
  kqDeclared: boolean
  kq: KqDeclaration | null
}

export class GameError extends Error {
  /** Machine-readable reason, e.g. NAME_TAKEN, ROOM_FULL. */
  readonly code: string

  constructor(message: string, code = 'ILLEGAL') {
    super(message)
    this.code = code
  }
}

export const is28 = (s: { variant?: Variant }) => s.variant === 'twentyEight'
export const rulesOf = (s: { players: PlayerCount; variant?: Variant }): ModeRules =>
  is28(s) ? TWENTY_EIGHT.mode : modeRules(s.players)
export const rankFor = (s: { variant?: Variant }) => (is28(s) ? rankValue28 : rankValue)
const scoresFor = (s: { variant?: Variant }) => (is28(s) ? TWENTY_EIGHT.scores : RULES.scores)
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
export function totalTricks(s: Pick<GameState, 'contract' | 'players'> & { variant?: Variant }): number {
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
  variant: Variant = RULES.defaultVariant,
): GameState {
  const twentyEight = variant === 'twentyEight'
  if (twentyEight) players = TWENTY_EIGHT.mode.players
  return {
    variant,
    players,
    phase: 'dealing1',
    pausedPhase: null,
    roundNo,
    dealer,
    deck: shuffle(twentyEight ? createDeck28() : createDeck(), rng),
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
    hiddenTrump: null,
    trumpRevealed: false,
    mustTrump: null,
    cardPoints: { A: 0, B: 0 },
    target: null,
    kqDeclared: false,
    kq: null,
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
  if (is28(s) && s.hiddenTrump?.card) {
    s.hands[s.hiddenTrump.owner] = s.hands[s.hiddenTrump.owner].filter((c) => c !== s.hiddenTrump!.card)
  }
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

/**
 * 28: open bidding. It goes round and round until the three players after the
 * highest bid have all passed; a player who passed may bid again on a later turn.
 */
function finishBiddingTurn28(s: GameState, seat: number) {
  const high = highestBid(s)
  // Settled by the dealer's forced bid, or by everyone else passing after the highest bid.
  const othersPassed = high !== null && s.bids.length - 1 - s.bids.indexOf(high) === s.players - 1
  if (!high || !(high.forced || othersPassed)) {
    s.currentTurn = nextSeat(s, seat)
    return
  }
  s.contract = { type: 'bid', declarer: high.seat, team: teamOfSeat(high.seat), bid: high.amount, forced: high.forced }
  s.target = high.amount
  s.currentTurn = high.seat
  s.phase = 'chooseTrump'
}

function finishBiddingTurn(s: GameState, seat: number) {
  if (is28(s)) return finishBiddingTurn28(s, seat)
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
 * In 28 the trump is hidden: see chooseHiddenTrump.
 */
export function chooseTrump(state: GameState, seat: number, trump: Trump, card?: Card): GameState {
  if (is28(state)) return chooseHiddenTrump(state, seat, trump, card)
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

// ---------------------------------------------------------------- 28: hidden trump

/** Where play starts once trump is set: the declarer leads half court and full court. */
function startPlay(s: GameState, phase: 'playing' | 'halfCourtPlay' | 'dealing2', seat: number) {
  s.phase = phase
  s.currentTurn = phase === 'dealing2' ? null : seat
}

/**
 * 28: the declarer picks trump in secret from the 5 options (4 suits or no trump).
 * None of their own cards disappear; all cards remain in their hand.
 */
export function chooseHiddenTrump(state: GameState, seat: number, trump: Trump, _card?: Card): GameState {
  requirePhase(state, 'chooseTrump', 'halfCourtTrump', 'fullCourtTrump')
  requireDeclarer(state, seat)
  if (!isTrump(trump)) fail('Unknown trump')
  const s = clone(state)
  const contract = s.contract!
  // A full court declarer changing trump: the old face-down card goes back to its owner.
  const old = s.hiddenTrump
  if (old?.card) s.hands[old.owner].push(old.card)
  s.hiddenTrump = { trump, card: null, owner: seat }
  s.trump = null
  s.trumpRevealed = false
  emit(s, { type: 'trumpHidden', seat, contractType: contract.type, kept: false })
  if (s.phase === 'chooseTrump') startPlay(s, 'dealing2', seat)
  else startPlay(s, s.phase === 'halfCourtTrump' ? 'halfCourtPlay' : 'playing', seat)
  return s
}

/** 28: the full court declarer keeps the current hidden trump (still face down). */
export function keepTrump(state: GameState, seat: number): GameState {
  if (!is28(state)) fail('Choose a trump')
  requirePhase(state, 'fullCourtTrump')
  requireDeclarer(state, seat)
  const s = clone(state)
  emit(s, { type: 'trumpHidden', seat, contractType: 'fullCourt', kept: true })
  startPlay(s, 'playing', seat)
  return s
}

/**
 * 28: a player who can't follow the suit led may ask for the hidden trump.
 * It is shown to everyone, the face-down card goes back to its owner, and
 * the asker must then play a trump if they have one.
 */
export function canRevealTrump(s: GameState, seat: number): boolean {
  if (!is28(s) || s.trumpRevealed || !s.hiddenTrump) return false
  if ((s.phase !== 'playing' && s.phase !== 'halfCourtPlay') || s.currentTurn !== seat || s.trick.length === 0) return false
  const led = suitOf(s.trick[0].card)
  return !s.hands[seat].some((c) => suitOf(c) === led)
}

function doReveal(s: GameState, seat: number, asked: boolean) {
  const h = s.hiddenTrump!
  if (h.card) s.hands[h.owner].push(h.card)
  s.trump = h.trump
  s.trumpRevealed = true
  emit(s, { type: 'trumpReveal', seat, trump: h.trump, card: h.card, asked })
}

export function revealTrump(state: GameState, seat: number): GameState {
  requirePhase(state, 'playing', 'halfCourtPlay')
  if (!is28(state)) fail('There is no hidden trump')
  if (state.trumpRevealed) fail('Trump has already been revealed')
  requireTurn(state, seat)
  if (!canRevealTrump(state, seat)) fail('You can ask for trump only when you cannot follow the suit led')
  const s = clone(state)
  doReveal(s, seat, true)
  const trump = s.trump
  if (trump !== 'none' && s.hands[seat].some((c) => suitOf(c) === trump)) s.mustTrump = seat
  return s
}

/** 28: the trump owner must play the face-down card when it is all they have left. */
function autoReveal(s: GameState) {
  const h = s.hiddenTrump
  if (!is28(s) || s.trumpRevealed || !h?.card || s.currentTurn !== h.owner) return
  if (s.hands[h.owner].length === 0) doReveal(s, h.owner, false)
}

// ---------------------------------------------------------------- 28: K-Q

/**
 * 28: a player holding the King and Queen of the revealed trump may show
 * them together once their team has won a trick. Once per round, for
 * anyone; only in a normal bid (full court is always 28, half court counts
 * tricks). The bidding team lowers its target by 4, the other team raises
 * it by 4, within 16-28.
 */
export function canDeclareKQ(s: GameState, seat: number): boolean {
  if (!is28(s) || s.kqDeclared || !s.trumpRevealed || s.phase !== 'playing') return false
  if (s.contract?.type !== 'bid' || !isSuit(s.trump)) return false
  const team = teamOfSeat(seat)
  if (!s.tricks.some((t) => teamOfSeat(t.winner) === team)) return false
  const hand = s.hands[seat]
  return hand.includes(`K${s.trump}`) && hand.includes(`Q${s.trump}`)
}

export function declareKQ(state: GameState, seat: number): GameState {
  requirePhase(state, 'playing')
  if (!is28(state)) fail('K-Q is only part of 28')
  if (state.kqDeclared) fail('K-Q has already been declared this round')
  if (!canDeclareKQ(state, seat)) {
    fail('You need the King and Queen of the revealed trump, and your team must have won a trick')
  }
  const s = clone(state)
  const c = s.contract!
  const team = teamOfSeat(seat)
  const { kqAdjust, targetRange } = TWENTY_EIGHT
  const moved = s.target! + (team === c.team ? -kqAdjust : kqAdjust)
  s.target = Math.min(targetRange.max, Math.max(targetRange.min, moved))
  const cards = [`K${s.trump}`, `Q${s.trump}`]
  s.kqDeclared = true
  s.kq = { seat, team, cards }
  emit(s, { type: 'kq', seat, team, cards, target: s.target })
  return s
}

/** 28: the cards from the deck that will be dealt to `seat` in the second deal. */
export function nextDealCardsForSeat(state: GameState, seat: number): Card[] {
  const { cardsPerDeal } = rulesOf(state)
  const dealOrder = (seat - leftOfDealer(state) + state.players) % state.players
  const startIndex = dealOrder * cardsPerDeal
  return state.deck.slice(startIndex, startIndex + cardsPerDeal)
}

/** 28: pick a blind trump at random (or by index) from the declarer's next 4 cards. */
export function chooseBlindTrump28(state: GameState, seat: number, cardIndex?: number, rng: Rng = Math.random): GameState {
  requirePhase(state, 'chooseTrump')
  requireDeclarer(state, seat)
  const nextCards = nextDealCardsForSeat(state, seat)
  if (nextCards.length === 0) fail('No cards left to pick from')
  const idx = cardIndex !== undefined && cardIndex >= 0 && cardIndex < nextCards.length
    ? cardIndex
    : Math.floor(rng() * nextCards.length)
  const picked = nextCards[idx]
  const s = clone(state)
  const contract = s.contract!
  const trump = suitOf(picked)
  s.hiddenTrump = { trump, card: picked, owner: seat }
  s.trump = null
  s.trumpRevealed = false
  emit(s, { type: 'trumpHidden', seat, contractType: contract.type, kept: false })
  startPlay(s, 'dealing2', seat)
  return s
}

/** Only for the dealer's forced bid in Chagdi, or blind trump pick from next 4 cards in 28. */
export function chooseBlindTrump(state: GameState, seat: number, cardIndex?: number, rng: Rng = Math.random): GameState {
  if (is28(state)) return chooseBlindTrump28(state, seat, cardIndex, rng)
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
  if (is28(s)) s.target = TWENTY_EIGHT.totalPoints // full court is always all 28 points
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
export function playingSeats(s: Pick<GameState, 'players' | 'contract'> & { variant?: Variant }): number[] {
  const all = Array.from({ length: s.players }, (_, seat) => seat)
  const c = s.contract

  if (c?.type !== 'halfCourt' || s.variant === 'chagdi') {
    return all
  }

  return all.filter(
    (seat) => seat === c.declarer || teamOfSeat(seat) !== c.team
  )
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
  if (following.length > 0) return following
  // 28: having asked for trump, you must play one if you can.
  if (s.mustTrump === seat && s.trump && s.trump !== 'none') {
    const trumps = hand.filter((c) => suitOf(c) === s.trump)
    if (trumps.length > 0) return trumps
  }
  return hand.slice()
}

/**
 * Highest trump wins; with no trump played (or no trump), the highest card of
 * the suit led. With no trump, the suit led acts as a temporary trump: it is
 * set by each trick's first card, and no other suit can beat it.
 * In 28 a trump-suit card played before the trump was revealed is not a trump.
 */
export function resolveTrick(
  plays: readonly TrickPlay[],
  trump: Trump | null,
  rank: (card: Card) => number = rankValue,
): number {
  if (plays.length === 0) fail('Empty trick')
  const led: Suit = suitOf(plays[0].card)
  const trumps = trump && trump !== 'none' ? plays.filter((p) => suitOf(p.card) === trump && !p.beforeReveal) : []
  const contenders = trumps.length > 0 ? trumps : plays.filter((p) => suitOf(p.card) === led)
  return contenders.reduce((best, p) => (rank(p.card) > rank(best.card) ? p : best)).seat
}

/** The suit that wins a trick when no trump is in play: the first card's suit (null before a lead). */
export function temporaryTrump(s: Pick<GameState, 'trick'>): Suit | null {
  return s.trick.length > 0 ? suitOf(s.trick[0].card) : null
}

/**
 * True once a number bid can no longer be made: the non-bidding team has won
 * tricksPerRound + 1 - bid tricks (6 players: 9 - bid; 4 players: 13 - bid).
 */
export function bidDefeated(s: GameState): boolean {
  if (is28(s)) return false // 28 bids are scored on points at the end of the round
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
  const play: TrickPlay = { seat, card }
  if (auto) play.auto = auto
  if (is28(s) && !s.trumpRevealed) play.beforeReveal = true
  s.trick.push(play)
  s.mustTrump = null
  if (s.trick.length < playingSeats(s).length) {
    s.currentTurn = nextPlayingSeat(s, seat)
    autoReveal(s)
    return s
  }
  const winner = resolveTrick(s.trick, s.trump, rankFor(s))
  const winTeam = teamOfSeat(winner)
  s.tricks.push({ plays: s.trick, winner })
  s.tricksWon[winTeam]++
  if (is28(s)) s.cardPoints[winTeam] += pointsIn(s.trick)
  emit(s, { type: 'trick', winner, plays: s.trick })
  s.trick = []
  const contract = s.contract!
  // Half court fails on the first trick lost: only the declarer plays for
  // their team, so they must win every trick. Chagdi's full court fails the
  // same way; 28's full court fails once the other team takes any points.
  const lost = teamOfSeat(winner) !== contract.team
  const failed = contract.type === 'halfCourt' ? lost
    : contract.type === 'fullCourt' ? (is28(s) ? s.cardPoints[otherTeam(contract.team)] > 0 : lost)
      : false
  if (failed || s.tricks.length === totalTricks(s)) return finishRound(s, false)
  if (bidDefeated(s)) return finishRound(s, true)
  s.currentTurn = winner
  autoReveal(s)
  return s
}

// ---------------------------------------------------------------- scoring

export function scoreRound(s: GameState, endedEarly = false): RoundResult {
  const c = s.contract
  const trump = s.trump ?? s.hiddenTrump?.trump ?? null
  if (!c || trump === null) fail('No contract to score')
  const tricksWon = { ...s.tricksWon }
  const twentyEight = is28(s)
  const made = twentyEight
    ? c.type === 'bid' ? s.cardPoints[c.team] >= s.target!
      : c.type === 'fullCourt' ? s.cardPoints[otherTeam(c.team)] === 0 && s.tricks.length === totalTricks(s)
        : tricksWon[otherTeam(c.team)] === 0 && s.tricks.length === totalTricks(s)
    : c.type === 'bid'
      ? tricksWon[c.team] >= c.bid!
      : tricksWon[otherTeam(c.team)] === 0 && s.tricks.length === totalTricks(s)
  const scores = scoresFor(s)[c.type]
  return {
    contractType: c.type,
    declarer: c.declarer,
    team: c.team,
    bid: c.type === 'bid' ? c.bid : null,
    replacedBid: c.type === 'fullCourt' ? c.bid : null,
    trump,
    blindTrumpCard: s.blindTrump ? s.blindTrumpCard : null,
    tricksWon,
    made,
    points: made ? scores.made : scores.failed,
    endedEarly: endedEarly && !made,
    cardPoints: twentyEight ? { ...s.cardPoints } : null,
    target: twentyEight && c.type !== 'halfCourt' ? s.target : null,
    kq: s.kq,
  }
}

function finishRound(s: GameState, endedEarly: boolean): GameState {
  // 28: a trump still face down is shown to everyone once the round is over.
  if (is28(s) && !s.trumpRevealed && s.hiddenTrump) {
    if (s.hiddenTrump.card) s.hands[s.hiddenTrump.owner].push(s.hiddenTrump.card)
    s.trump = s.hiddenTrump.trump
    s.trumpRevealed = true
  }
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
