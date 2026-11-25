import { describe, expect, it } from 'vitest'
import {
  type Card, type GameState, chooseTrump, dealInitial, dealRest, declineFullCourt, getLegalMoves, pass,
  placeBid, playCard, resolveTrick, startRound,
} from '../index.ts'
import { seeded, setHands } from './helpers.ts'

const plays = (...cards: Card[]) => cards.map((card, seat) => ({ seat, card }))

describe('resolveTrick', () => {
  it('without trump: the highest card of the suit led wins; other suits never win', () => {
    expect(resolveTrick(plays('9S', 'KS', '3S', 'AH', 'QS', 'AD'), 'none')).toBe(1)
    expect(resolveTrick(plays('3C', 'AH', 'AS', 'AD', 'KH', '4C'), 'none')).toBe(5)
    expect(resolveTrick(plays('TD', '9D', '3S', '3H', 'JD', '8D'), null)).toBe(4)
  })

  it('with trump: any trump beats the suit led, and the highest trump wins', () => {
    expect(resolveTrick(plays('AS', 'KS', '3H', 'QS', 'JS', 'TS'), 'H')).toBe(2)
    expect(resolveTrick(plays('AS', '4H', '3H', 'QH', 'JS', 'TS'), 'H')).toBe(3)
    expect(resolveTrick(plays('AS', 'KS', 'QS', 'JS', 'TS', '9S'), 'H')).toBe(0) // no trump played
  })

  it('a led trump suit just plays as the highest trump', () => {
    expect(resolveTrick(plays('5H', '4H', 'AS', '9H', '3H', 'AC'), 'H')).toBe(3)
  })

  it('A > K > Q > J > 10 > 9 > ... > 3', () => {
    const order: Card[] = ['AS', 'KS', 'QS', 'JS', 'TS', '9S', '8S', '7S', '6S', '5S', '4S', '3S']
    for (let i = 0; i < order.length - 1; i++) {
      expect(resolveTrick(plays(order[i + 1], order[i]), 'none')).toBe(1)
    }
  })
})

// seat 0..5 hands for an 8-card hand; dealer 5, seat 0 leads.
const HANDS: Card[][] = [
  ['AS', 'KS', '3H', '4H', '3D', '4D', '3C', '4C'],
  ['QS', 'JS', '5H', '6H', '5D', '6D', '5C', '6C'],
  ['AH', 'KH', 'QH', 'JH', 'TH', '9H', '8H', '7H'], // no spades
  ['TS', '9S', '7D', '8D', '7C', '8C', '9C', 'TC'],
  ['8S', '7S', '9D', 'TD', 'JD', 'QD', 'JC', 'QC'],
  ['6S', '5S', '4S', '3S', 'KD', 'AD', 'KC', 'AC'],
]

function normalPlay(): GameState {
  let s = dealInitial(startRound(1, 5, seeded(2)))
  s = placeBid(s, 0, 5)
  for (let i = 0; i < 5; i++) s = pass(s, s.currentTurn!)
  s = chooseTrump(s, 0, 'H')
  s = dealRest(s)
  for (let seat = 0; seat < 6; seat++) s = declineFullCourt(s, seat)
  return setHands(s, HANDS)
}

describe('trick play', () => {
  it('the player on the dealer\'s left leads the first trick of a normal hand', () => {
    const s = normalPlay()
    expect(s.phase).toBe('playing')
    expect(s.currentTurn).toBe(0)
    expect(getLegalMoves(s, 0)).toHaveLength(8)
    expect(getLegalMoves(s, 1)).toEqual([])
    expect(() => playCard(s, 1, 'QS')).toThrow("It's not your turn")
  })

  it('must follow the suit led when possible', () => {
    const s = playCard(normalPlay(), 0, 'AS')
    expect(getLegalMoves(s, 1)).toEqual(['QS', 'JS'])
    expect(() => playCard(s, 1, '5H')).toThrow('follow the suit')
    expect(() => playCard(s, 1, 'AH')).toThrow("isn't in your hand")
  })

  it('may play any card (trump or discard) when void in the suit led', () => {
    let s = playCard(normalPlay(), 0, 'AS')
    s = playCard(s, 1, 'QS')
    expect(getLegalMoves(s, 2)).toHaveLength(8)
  })

  it('awards the trick to the highest trump and the winner leads next', () => {
    let s = normalPlay()
    for (const [seat, card] of [[0, 'AS'], [1, 'QS'], [2, '7H'], [3, 'TS'], [4, '8S'], [5, '6S']] as const) {
      s = playCard(s, seat, card)
    }
    expect(s.tricks[0]).toEqual({ winner: 2, plays: plays('AS', 'QS', '7H', 'TS', '8S', '6S') })
    expect(s.tricksWon).toEqual({ A: 1, B: 0 })
    expect(s.trick).toEqual([])
    expect(s.currentTurn).toBe(2)
    expect(s.hands[0]).not.toContain('AS')
  })

  it('a low trump beats the Ace of the suit led, and a led trump suit is won by the highest trump', () => {
    let s = normalPlay()
    for (const [seat, card] of [[0, '3D'], [1, '6D'], [2, '7H'], [3, '8D'], [4, 'QD'], [5, 'AD']] as const) {
      s = playCard(s, seat, card)
    }
    expect(s.tricks[0].winner).toBe(2) // 7 of Hearts (trump) beats the Ace of Diamonds
    for (const [seat, card] of [[2, '8H'], [3, '7D'], [4, '9D'], [5, 'KD'], [0, '4H'], [1, '6H']] as const) {
      s = playCard(s, seat, card)
    }
    expect(s.tricks[1].winner).toBe(2)
    expect(s.tricksWon).toEqual({ A: 2, B: 0 })
  })

  it('plays all 8 tricks of a number bid', () => {
    let s = normalPlay()
    while (s.phase === 'playing') s = playCard(s, s.currentTurn!, getLegalMoves(s, s.currentTurn!)[0])
    expect(s.phase).toBe('roundOver')
    expect(s.tricks).toHaveLength(8)
    expect(s.tricksWon.A + s.tricksWon.B).toBe(8)
    for (const hand of s.hands) expect(hand).toEqual([])
  })
})
