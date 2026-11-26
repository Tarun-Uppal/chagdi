// Cards for 28: the 32-card deck, its ranking and card points. The round
// flow lives in game.ts, which switches on GameState.variant.

import { type Card, SUITS, rankOf } from './cards.ts'

/** High to low: Jack, 9, Ace, 10, King, Queen, 8, 7. */
export const RANKS_28 = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7'] as const

const POINTS: Record<string, number> = { J: 3, '9': 2, A: 1, T: 1 }

export function createDeck28(): Card[] {
  const deck: Card[] = []
  for (const suit of SUITS) for (const rank of RANKS_28) deck.push(rank + suit)
  return deck
}

/** Higher number = stronger card in 28. J = 8 ... 7 = 1. */
export function rankValue28(card: Card): number {
  return RANKS_28.length - (RANKS_28 as readonly string[]).indexOf(rankOf(card))
}

/** J 3, 9 2, A 1, 10 1, everything else 0 (28 in the whole deck). */
export function cardPoints(card: Card): number {
  return POINTS[rankOf(card)] ?? 0
}

export function pointsIn(cards: readonly { card: Card }[]): number {
  return cards.reduce((sum, p) => sum + cardPoints(p.card), 0)
}
