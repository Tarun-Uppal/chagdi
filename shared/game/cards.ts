export type Suit = 'S' | 'H' | 'D' | 'C'
export type Trump = Suit | 'none'
export type TeamId = 'A' | 'B'

/** A card is a two-character code: rank then suit, e.g. "AS", "TH" (10 of Hearts), "3C". */
export type Card = string

export const SUITS: readonly Suit[] = ['S', 'H', 'D', 'C']
/** High to low. The 2s are removed from the deck. */
export const RANKS = ['A', 'K', 'Q', 'J', 'T', '9', '8', '7', '6', '5', '4', '3'] as const
export type Rank = (typeof RANKS)[number]

export const SUIT_NAMES: Record<Suit, string> = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' }
export const SUIT_SYMBOLS: Record<Suit, string> = { S: '♠', H: '♥', D: '♦', C: '♣' }
const RANK_NAMES: Record<Rank, string> = {
  A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10',
  '9': '9', '8': '8', '7': '7', '6': '6', '5': '5', '4': '4', '3': '3',
}

export type Rng = () => number

export function suitOf(card: Card): Suit {
  return card[1] as Suit
}

export function rankOf(card: Card): Rank {
  return card[0] as Rank
}

/** Higher number = stronger card. A = 12 ... 3 = 1. */
export function rankValue(card: Card): number {
  return RANKS.length - RANKS.indexOf(rankOf(card))
}

export function rankLabel(card: Card): string {
  const r = rankOf(card)
  return r === 'T' ? '10' : r
}

export function cardName(card: Card): string {
  return `${RANK_NAMES[rankOf(card)]} of ${SUIT_NAMES[suitOf(card)]}`
}

export function trumpName(trump: Trump | null): string {
  if (trump === null) return 'Not chosen'
  return trump === 'none' ? 'No trump' : SUIT_NAMES[trump]
}

export function isSuit(value: unknown): value is Suit {
  return typeof value === 'string' && (SUITS as readonly string[]).includes(value)
}

export function isTrump(value: unknown): value is Trump {
  return value === 'none' || isSuit(value)
}

export function isCard(value: unknown): value is Card {
  return typeof value === 'string' && value.length === 2 &&
    (RANKS as readonly string[]).includes(value[0]) && isSuit(value[1])
}

export function createDeck(): Card[] {
  const deck: Card[] = []
  for (const suit of SUITS) for (const rank of RANKS) deck.push(rank + suit)
  return deck
}

/** Fisher–Yates; returns a new array. */
export function shuffle<T>(items: readonly T[], rng: Rng = Math.random): T[] {
  const out = items.slice()
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Sort for display: grouped by suit, high to low within a suit. */
export function sortHand(cards: readonly Card[], rank: (card: Card) => number = rankValue): Card[] {
  return cards.slice().sort((a, b) =>
    SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) || rank(b) - rank(a))
}

export function teamOfSeat(seat: number): TeamId {
  return seat % 2 === 0 ? 'A' : 'B'
}

export function otherTeam(team: TeamId): TeamId {
  return team === 'A' ? 'B' : 'A'
}
