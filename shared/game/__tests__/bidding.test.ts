import { describe, expect, it } from 'vitest'
import {
  type GameState, MODES, callHalfCourt, chooseTrump, dealInitial, dealRest, isForcedDealerTurn, pass,
  placeBid, startRound, validBidAmounts,
} from '../index.ts'
import { seeded } from './helpers.ts'

function bidding(dealer = 0): GameState {
  return dealInitial(startRound(1, dealer, seeded(dealer + 11)))
}

function passAll(s: GameState, count: number): GameState {
  for (let i = 0; i < count; i++) s = pass(s, s.currentTurn!)
  return s
}

describe('first deal', () => {
  it('deals 4 cards to each player from a 48-card deck with no 2s', () => {
    const start = startRound(1, 0, seeded(1))
    expect(start.deck).toHaveLength(48)
    expect(start.deck.some((c) => c[0] === '2')).toBe(false)
    const s = dealInitial(start)
    for (const hand of s.hands) expect(hand).toHaveLength(4)
    expect(s.deck).toHaveLength(24)
    expect(new Set(s.hands.flat()).size).toBe(24)
  })
})

describe('bidding', () => {
  it('starts with the player on the dealer\'s left and goes clockwise, ending with the dealer', () => {
    for (const dealer of [0, 3, 5]) {
      let s = bidding(dealer)
      const order: number[] = []
      for (let i = 0; i < 6; i++) {
        order.push(s.currentTurn!)
        s = i === 0 ? placeBid(s, s.currentTurn!, 5) : pass(s, s.currentTurn!)
      }
      expect(order).toEqual([1, 2, 3, 4, 5, 6].map((k) => (dealer + k) % 6))
      expect(order.at(-1)).toBe(dealer)
    }
  })

  it('rejects moves out of turn', () => {
    const s = bidding(0)
    expect(() => placeBid(s, 2, 5)).toThrow("It's not your turn")
    expect(() => pass(s, 0)).toThrow("It's not your turn")
    expect(() => callHalfCourt(s, 4)).toThrow("It's not your turn")
  })

  it('goes around once only: after the dealer, the highest bidder wins and chooses trump', () => {
    let s = bidding(0)
    s = placeBid(s, 1, 5)
    s = pass(s, 2)
    s = placeBid(s, 3, 7)
    s = pass(s, 4)
    s = pass(s, 5)
    s = pass(s, 0) // dealer may pass because someone bid
    expect(s.phase).toBe('chooseTrump')
    expect(s.contract).toEqual({ type: 'bid', declarer: 3, team: 'B', bid: 7, forced: false })
    expect(s.currentTurn).toBe(3)
    expect(() => pass(s, 3)).toThrow()
    expect(() => placeBid(s, 1, 8)).toThrow()
  })

  it('enforces a minimum of 5 and a maximum of 8', () => {
    const s = bidding(0)
    expect(() => placeBid(s, 1, 4)).toThrow('between 5 and 8')
    expect(() => placeBid(s, 1, 9)).toThrow('between 5 and 8')
    expect(() => placeBid(s, 1, 5.5)).toThrow()
    expect(validBidAmounts(s)).toEqual([5, 6, 7, 8])
    expect(placeBid(s, 1, 8).bids[0]).toEqual({ seat: 1, call: 'bid', amount: 8, forced: false })
  })

  it('only accepts bids higher than the current highest', () => {
    let s = placeBid(bidding(0), 1, 6)
    expect(validBidAmounts(s)).toEqual([7, 8])
    expect(() => placeBid(s, 2, 6)).toThrow('higher than 6')
    expect(() => placeBid(s, 2, 5)).toThrow('higher than 6')
    s = placeBid(s, 2, 8)
    expect(validBidAmounts(s)).toEqual([])
    expect(() => placeBid(s, 3, 8)).toThrow('higher than 8')
  })

  it('a dealer\'s bid also has to beat the highest bid', () => {
    let s = placeBid(bidding(0), 1, 7)
    s = passAll(s, 4)
    expect(s.currentTurn).toBe(0)
    expect(isForcedDealerTurn(s)).toBe(false)
    expect(() => placeBid(s, 0, 5)).toThrow('higher than 7')
    s = placeBid(s, 0, 8)
    expect(s.contract!.declarer).toBe(0)
    expect(s.contract!.forced).toBe(false)
    expect(s.phase).toBe('chooseTrump')
  })
})

describe('forced dealer bid', () => {
  it('the dealer cannot pass when all 5 others passed', () => {
    const s = passAll(bidding(2), 5)
    expect(s.currentTurn).toBe(2)
    expect(isForcedDealerTurn(s)).toBe(true)
    expect(() => pass(s, 2)).toThrow('must bid 5 or call Half court')
  })

  it('the dealer must bid exactly 5 (higher bids are not offered)', () => {
    const s = passAll(bidding(2), 5)
    expect(validBidAmounts(s)).toEqual([5])
    expect(() => placeBid(s, 2, 6)).toThrow('must bid 5')
    const after = placeBid(s, 2, 5)
    expect(after.phase).toBe('dealerTrumpMode')
    expect(after.contract).toEqual({ type: 'bid', declarer: 2, team: 'A', bid: 5, forced: true })
    expect(after.bids.at(-1)).toEqual({ seat: 2, call: 'bid', amount: 5, forced: true })
  })

  it('the dealer may call Half court instead', () => {
    const s = callHalfCourt(passAll(bidding(2), 5), 2)
    expect(s.phase).toBe('halfCourtTrump')
    expect(s.contract!.type).toBe('halfCourt')
    expect(s.contract!.declarer).toBe(2)
  })

  it('choosing a suit after a forced bid proceeds like a normal number bid', () => {
    let s = placeBid(passAll(bidding(2), 5), 2, 5)
    s = chooseTrump(s, 2, 'C')
    expect(s.trump).toBe('C')
    expect(s.blindTrump).toBe(false)
    expect(s.phase).toBe('dealing2')
  })
})

describe('trump for a number bid', () => {
  it('must be a suit (no "no trump"), chosen by the winning bidder, then the rest is dealt', () => {
    let s = placeBid(bidding(0), 1, 6)
    s = passAll(s, 5)
    expect(() => chooseTrump(s, 1, 'none')).toThrow('needs a trump suit')
    expect(() => chooseTrump(s, 2, 'S')).toThrow('Only the declarer')
    s = chooseTrump(s, 1, 'S')
    expect(s.phase).toBe('dealing2')
    s = dealRest(s)
    for (const hand of s.hands) expect(hand).toHaveLength(MODES[6].tricksPerRound)
    expect(s.deck).toHaveLength(0)
    expect(new Set(s.hands.flat()).size).toBe(48)
    expect(s.phase).toBe('fullCourtCall')
  })
})
