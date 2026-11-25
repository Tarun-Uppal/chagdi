import { describe, expect, it } from 'vitest'
import {
  type GameState, type Room, advanceAuto, applyGameAction, buildRoomView, chooseBlindTrump, dealInitial,
  dealRest, getLegalMoves, pass, placeBid, revealBlindTrump, startRound, suitOf,
} from '../index.ts'
import { playerAtSeat, seeded, startedRoom } from './helpers.ts'

function forcedBid(dealer = 0): GameState {
  let s = dealInitial(startRound(1, dealer, seeded(5)))
  for (let i = 0; i < 5; i++) s = pass(s, s.currentTurn!)
  return placeBid(s, dealer, 5)
}

function blindDealt(dealer = 0): GameState {
  return dealRest(chooseBlindTrump(forcedBid(dealer), dealer))
}

describe('blind trump', () => {
  it('is offered only on the dealer\'s forced bid of 5', () => {
    let s = dealInitial(startRound(1, 0, seeded(5)))
    s = placeBid(s, 1, 5)
    for (let i = 0; i < 5; i++) s = pass(s, s.currentTurn!)
    expect(s.phase).toBe('chooseTrump')
    expect(() => chooseBlindTrump(s, 1)).toThrow()

    // Dealer outbidding a real bid is not forced either.
    let t = dealInitial(startRound(1, 0, seeded(5)))
    t = placeBid(t, 1, 5)
    for (let i = 0; i < 4; i++) t = pass(t, t.currentTurn!)
    t = placeBid(t, 0, 6)
    expect(() => chooseBlindTrump(t, 0)).toThrow()

    const forced = forcedBid(0)
    expect(forced.phase).toBe('dealerTrumpMode')
    expect(() => chooseBlindTrump(forced, 3)).toThrow()
    const blind = chooseBlindTrump(forced, 0)
    expect(blind.blindTrump).toBe(true)
    expect(blind.trump).toBeNull()
    expect(blind.phase).toBe('dealing2')
  })

  it('is revealed after the second deal, before the full court call', () => {
    const s = blindDealt(0)
    expect(s.phase).toBe('blindTrumpReveal')
    expect(s.blindTrumpCard).toBeNull()
    const revealed = revealBlindTrump(s, seeded(1))
    expect(revealed.phase).toBe('fullCourtCall')
  })

  it('picks the card from the dealer\'s 4 newly dealt cards only, and its suit becomes trump', () => {
    for (const dealer of [0, 3]) {
      const s = blindDealt(dealer)
      const newCards = s.hands[dealer].slice(4, 8)
      const picked = new Set<string>()
      for (const r of [0, 0.25, 0.5, 0.75, 0.999]) {
        const revealed = revealBlindTrump(s, () => r)
        expect(newCards).toContain(revealed.blindTrumpCard)
        expect(revealed.trump).toBe(suitOf(revealed.blindTrumpCard!))
        picked.add(revealed.blindTrumpCard!)
      }
      expect(picked).toEqual(new Set(newCards))
      for (let seed = 1; seed < 40; seed++) {
        const card = revealBlindTrump(s, seeded(seed)).blindTrumpCard!
        expect(s.hands[dealer].slice(0, 4)).not.toContain(card)
        expect(newCards).toContain(card)
      }
    }
  })

  it('the card stays in the dealer\'s hand and is played normally', () => {
    const s = revealBlindTrump(blindDealt(0), () => 0)
    expect(s.hands[0]).toHaveLength(8)
    expect(s.hands[0]).toContain(s.blindTrumpCard)
    expect(s.events.at(-1)).toMatchObject({ type: 'blindReveal', seat: 0, card: s.blindTrumpCard })
  })

  it('is revealed to every client, while other hands stay hidden', () => {
    // Drive a full room through to the reveal.
    let room: Room = startedRoom(seeded(9))
    room = advanceAuto(room) // first deal
    const dealer = room.game!.dealer
    for (let i = 0; i < 5; i++) room = applyGameAction(room, playerAtSeat(room, room.game!.currentTurn!), { type: 'pass' })
    room = applyGameAction(room, playerAtSeat(room, dealer), { type: 'bid', amount: 5 })
    room = applyGameAction(room, playerAtSeat(room, dealer), { type: 'blindTrump' })
    room = advanceAuto(room) // second deal
    expect(buildRoomView(room, 'p0', 0).game!.blindTrumpCard).toBeNull()
    room = advanceAuto(room, seeded(4)) // reveal
    const card = room.game!.blindTrumpCard!
    expect(card).toBeTruthy()

    for (const p of room.players) {
      const view = buildRoomView(room, p.id, 0).game!
      expect(view.blindTrumpCard).toBe(card)
      expect(view.blindTrumpCardInHand).toBe(true)
      expect(view.trump).toBe(suitOf(card))
      expect(view.myHand).toEqual(room.game!.hands[p.seat!])
      const json = JSON.stringify(buildRoomView(room, p.id, 0))
      for (let seat = 0; seat < 6; seat++) {
        if (seat === p.seat) continue
        for (const other of room.game!.hands[seat]) {
          if (other === card) continue
          expect(json).not.toContain(`"${other}"`)
        }
      }
    }
  })

  it('scores like any number bid and is marked blind in the history', () => {
    let room: Room = startedRoom(seeded(21))
    room = advanceAuto(room)
    const dealer = room.game!.dealer
    for (let i = 0; i < 5; i++) room = applyGameAction(room, playerAtSeat(room, room.game!.currentTurn!), { type: 'pass' })
    room = applyGameAction(room, playerAtSeat(room, dealer), { type: 'bid', amount: 5 })
    room = applyGameAction(room, playerAtSeat(room, dealer), { type: 'blindTrump' })
    room = advanceAuto(advanceAuto(room), seeded(2))
    for (let seat = 0; seat < 6; seat++) room = applyGameAction(room, playerAtSeat(room, seat), { type: 'noFullCourt' })
    while (room.game!.phase === 'playing') {
      const seat = room.game!.currentTurn!
      room = applyGameAction(room, playerAtSeat(room, seat), { type: 'play', card: getLegalMoves(room.game!, seat)[0] })
    }
    const rec = room.history[0]
    expect(rec.contractType).toBe('bid')
    expect(rec.bid).toBe(5)
    expect(rec.blindTrumpCard).not.toBeNull()
    expect(rec.points).toBe(rec.made ? 5 : -10)
  })
})
