import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import {
  type Card, type GameEvent, type RoomView, type TeamId, RULES, SUIT_SYMBOLS, cardName, rankValue, rankValue28, sortHand, suitOf, teamOfSeat,
  trumpName,
} from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { activeSeat, bidCallText, secondsLeft, turnBanner } from '../game.ts'
import { type Names, makeNames, shortCard } from '../names.ts'
import { useNow } from '../useRoom.ts'
import { ActionPanel } from './ActionPanel.tsx'
import { HostMenu } from './HostMenu.tsx'
import { InfoPanel } from './InfoPanel.tsx'
import { CardBack, PlayingCard } from './PlayingCard.tsx'
import { RoundSummary } from './RoundSummary.tsx'
import { Sidebar } from './Sidebar.tsx'

interface Props {
  view: RoomView
  act: (a: ClientAction) => Promise<unknown>
  clockOffset: number
}

interface Banner { key: number; text: string; tone: 'big' | 'info' | 'trick' }

interface Layout {
  /** Seat positions around the oval, relative to the viewer (0 = you, then clockwise). */
  seats: [number, number][]
  trick: [number, number][]
  /** Relative seats across the table, which show their name above their cards. */
  top: number[]
}

const LAYOUTS: Record<number, Layout> = {
  6: {
    seats: [[50, 100], [6, 76], [6, 24], [50, 0], [94, 24], [94, 76]],
    trick: [[50, 70], [30, 60], [30, 36], [50, 28], [70, 36], [70, 60]],
    top: [2, 3, 4],
  },
  4: {
    seats: [[50, 100], [6, 50], [50, 0], [94, 50]],
    trick: [[50, 70], [30, 48], [50, 28], [70, 48]],
    top: [2],
  },
}

const TIMEOUT_TEXT: Record<Extract<GameEvent, { type: 'timeout' }>['move'], string> = {
  play: 'a random card was played for',
  pass: 'Pass was called for',
  forcedBid: 'the compulsory bid with blind trump was made for',
  trump: 'a random trump suit was chosen for',
  noFullCourt: '"No full court" was answered for',
}

export function Table({ view, act, clockOffset }: Props) {
  const g = view.game!
  const m = view.rules
  const layout = LAYOUTS[view.playerCount]
  const names = useMemo(() => makeNames(view), [view])
  const me = g.mySeat
  const rel = (seat: number) => (seat - me + view.playerCount) % view.playerCount
  const active = activeSeat(g)
  const paused = g.phase === 'paused'
  const disconnected = view.players.filter((p) => !p.connected)
  const banner = turnBanner(g, names, m)
  const now = useNow(clockOffset, 250)
  const secs = secondsLeft(g, now)
  const timedSeats = new Set(secs === null ? [] : g.timer!.seats)
  // Half Court: everyone plays in Chagdi; the declarer's teammate sits out in 28.
  const halfCourtPhase = g.contract?.type === 'halfCourt' && (g.activePhase === 'halfCourtTrump' || g.activePhase === 'halfCourtPlay')
  const soloPhase = g.variant === 'twentyEight' && halfCourtPhase
  const sittingOut = new Set(soloPhase ? g.sittingOut : [])
  const iSitOut = sittingOut.has(me)

  const { callBanner, reveal, showLastTrick, autoNotice } = useEventEffects(g.roundNo, g.events, names, view)

  const legal = new Set(g.legalMoves)
  const myTurnToPlay = legal.size > 0 && !showLastTrick
  const hand = sortHand(g.myHand, g.variant === 'twentyEight' ? rankValue28 : rankValue)
  const [pending, setPending] = useState<Card | null>(null)

  async function play(card: Card) {
    if (pending || showLastTrick) return
    setPending(card)
    await act({ type: 'play', card })
    setPending(null)
  }

  const trickToShow = showLastTrick && g.lastTrick ? g.lastTrick.plays : g.trick
  const trickWinner = showLastTrick && g.lastTrick ? g.lastTrick.winner : null
  const dealing = g.activePhase === 'dealing1' || g.activePhase === 'dealing2'

  return (
    <main className="game">
      <div className="game-main">
        <header className={`turn-banner ${active !== null && names.isMe(active) ? 'mine' : ''} ${paused ? 'paused' : ''}`}>
          {paused ? (
            <>
              <div className="turn-title">Waiting for {joinNames(disconnected.map((p) => p.username))} to reconnect...</div>
              <div className="turn-sub">The game is paused and resumes automatically.</div>
            </>
          ) : (
            <>
              <div className="turn-title">
                {banner.title}
                {secs !== null && <span className={`countdown ${secs <= 10 ? 'low' : ''}`} aria-label={`${secs} seconds left`}>{secs}s</span>}
              </div>
              <div className="turn-sub">{banner.subtitle}</div>
              {disconnected.length > 0 && (
                <div className="disconnect-notice" role="status">
                  Waiting for {joinNames(disconnected.map((p) => p.username))} to reconnect...
                </div>
              )}
            </>
          )}
          {halfCourtPhase && (
            <div className="solo-line">
              {g.variant === 'chagdi' ? 'Half court: everyone plays': `Half court: ${names.name(g.contract!.declarer)} plays alone`}
              </div>
            )}
          {autoNotice && <div key={autoNotice.key} className="auto-notice" role="status">{autoNotice.text}</div>}
          <HostMenu view={view} act={act} />
        </header>

        <InfoPanel view={view} names={names} />

        <div className="table-wrap">
          <div className={`table-oval ${paused ? 'is-paused' : ''}`}>
            <div className="felt" />

            {callBanner && (
              <div key={callBanner.key} className={`call-banner ${callBanner.tone}`} role="status">{callBanner.text}</div>
            )}

            {Array.from({ length: view.playerCount }, (_, seat) => (
              <Seat
                key={seat}
                seat={seat}
                view={view}
                names={names}
                pos={layout.seats[rel(seat)]}
                top={layout.top.includes(rel(seat))}
                active={active === seat}
                secondsLeft={timedSeats.has(seat) ? secs : null}
                sittingOut={sittingOut.has(seat)}
              />
            ))}

            <div className="table-center">
              {dealing && (
                <div className="deck-anim" aria-label="Dealing">
                  {[0, 1, 2].map((i) => <CardBack key={i} size="md" style={{ '--i': i } as CSSProperties} />)}
                </div>
              )}
            </div>

            {trickToShow.map((p) => {
              const [x, y] = layout.trick[rel(p.seat)]
              const [sx, sy] = layout.seats[rel(p.seat)]
              return (
                <div
                  key={`${g.tricksPlayed}-${p.seat}-${p.card}`}
                  className={`trick-card ${trickWinner === p.seat ? 'winner' : ''} ${trickWinner !== null && trickWinner !== p.seat ? 'loser' : ''}`}
                  style={{ left: `${x}%`, top: `${y}%`, '--from-x': `${(sx - x) * 3}px`, '--from-y': `${(sy - y) * 3}px` } as CSSProperties}
                >
                  <PlayingCard card={p.card} size="sm" highlight={trickWinner === p.seat} />
                  <span className={`trick-label team-${teamOfSeat(p.seat)}`}>{names.label(p.seat)}</span>
                  {p.auto === 'timeout' && <span className="auto-label">Random (time&apos;s up)</span>}
                </div>
              )
            })}

            {reveal && (
              <div className="blind-reveal" role="status">
                <div className="flip">
                  <div className="flip-inner">
                    <CardBack size="md" className="flip-back" />
                    <PlayingCard card={reveal.card} size="lg" className="flip-front" />
                  </div>
                </div>
                <div className="reveal-text">
                  Trump is {trumpName(suitOf(reveal.card))} (from {names.possessive(reveal.seat)} {cardName(reveal.card)})
                </div>
              </div>
            )}
          </div>
        </div>

        <ActionPanel view={view} names={names} act={act} />

        {iSitOut && (
          <p className="sit-out-note">You sit out this half court: {names.name(g.contract!.declarer)} plays alone for your team.</p>
        )}
        <section className={`my-hand ${myTurnToPlay ? 'my-turn' : ''} ${iSitOut ? 'sitting-out' : ''}`} aria-label="Your hand">
          {hand.map((card) => {
            const dealIndex = g.myHand.indexOf(card)
            const isBlind = card === g.blindTrumpCard
            return (
              <PlayingCard
                key={`${g.roundNo}-${card}`}
                card={card}
                size="lg"
                className="deal-in"
                style={{ animationDelay: `${(dealIndex % m.cardsPerDeal) * 110}ms` }}
                playable={legal.has(card) && !pending && !paused && !showLastTrick}
                dimmed={myTurnToPlay && !legal.has(card)}
                badge={isBlind ? 'Revealed trump' : undefined}
                onClick={() => play(card)}
              />
            )
          })}
          {hand.length === 0 && <div className="muted empty-hand">{dealing ? 'Dealing...' : 'No cards'}</div>}
        </section>

        {g.activePhase === 'roundOver' && g.result && !showLastTrick && <RoundSummary view={view} names={names} act={act} />}
      </div>

      <Sidebar view={view} names={names} act={act} clockOffset={clockOffset} />

    </main>
  )
}

function Seat({ seat, view, names, pos, top, active, secondsLeft, sittingOut }: {
  seat: number
  view: RoomView
  names: Names
  pos: [number, number]
  /** Seats across the table show their name above their cards. */
  top: boolean
  active: boolean
  /** The turn countdown, when the clock is running for this seat. */
  secondsLeft: number | null
  /** A half court declarer's teammate: plays no cards this round. */
  sittingOut: boolean
}) {
  const g = view.game!
  const p = names.bySeat(seat)
  const team: TeamId = teamOfSeat(seat)
  const isMe = names.isMe(seat)
  const count = g.handCounts[seat]
  const bid = g.bids.find((b) => b.seat === seat)
  const declined = g.fullCourtDeclines.includes(seat)
  const isDeclarer = g.contract?.declarer === seat

  let bubble: string | null = null
  if (g.activePhase === 'fullCourtCall') bubble = declined ? 'No full court ✓' : bid ? bidCallText(bid) : null
  else if (['bidding', 'chooseTrump', 'dealerTrumpMode', 'halfCourtTrump', 'dealing2', 'blindTrumpReveal'].includes(g.activePhase)) {
    bubble = bid ? bidCallText(bid) : null
  }
  if (isDeclarer && g.contract!.type === 'fullCourt') bubble = 'Full court'
  if (isDeclarer && bubble === null && g.contract) bubble = g.contract.type === 'halfCourt' ? 'Half court' : `Bid ${g.contract.bid}`

  const showBlind = g.blindTrumpCard && g.blindTrumpCardInHand && seat === g.dealer && !isMe

  return (
    <div
      className={`seat team-${team} ${top ? 'seat-top' : ''} ${active ? 'active' : ''} ${isMe ? 'me' : ''} ${p && !p.connected ? 'offline' : ''} ${sittingOut ? 'sitting-out' : ''}`}
      style={{ left: `${pos[0]}%`, top: `${pos[1]}%` }}
    >
      {!isMe && count > 0 && !sittingOut && (
        <div className="backs" aria-label={`${count} cards`}>
          {Array.from({ length: count }, (_, i) => (
            <CardBack key={`${g.roundNo}-${i}`} className="deal-in" style={{ '--i': i, animationDelay: `${(i % view.rules.cardsPerDeal) * 110}ms` } as CSSProperties} />
          ))}
          <span className="count">{count}</span>
        </div>
      )}
      <div className="seat-plate">
        {seat === g.dealer && <span className="dealer-chip" title="Dealer">D</span>}
        <span className="seat-name">{p?.username ?? '—'}{isMe && <span className="you"> (you)</span>}</span>
        {p && !p.connected && <span className="tag warn">disconnected</span>}
        {secondsLeft !== null && <span className={`seat-timer ${secondsLeft <= 10 ? 'low' : ''}`}>{secondsLeft}s</span>}
        {sittingOut && <span className="tag sit-out-tag">Sitting out</span>}
        <span className="seat-team">{names.team(team)}</span>
      </div>
      {bubble && <div className={`bubble ${isDeclarer ? 'declarer' : ''}`}>{bubble}</div>}
      {g.twentyEight?.trumpHidden && g.twentyEight.hiddenTrumpOwner === seat && (
        <span
          className="tag hidden-trump-tag"
          title={
            seat === g.mySeat && g.twentyEight?.myHiddenTrump
              ? g.twentyEight.myHiddenTrump.card
                ? `Your hidden trump: ${shortCard(g.twentyEight.myHiddenTrump.card)}`
                : `Your hidden trump: ${trumpName(g.twentyEight.myHiddenTrump.trump)}`
              : "This player's face-down trump"
          }
        >
          {seat === g.mySeat && g.twentyEight?.myHiddenTrump
            ? g.twentyEight.myHiddenTrump.card
              ? `Hidden: ${shortCard(g.twentyEight.myHiddenTrump.card)}`
              : `Hidden: ${g.twentyEight.myHiddenTrump.trump === 'none' ? 'None' : SUIT_SYMBOLS[g.twentyEight.myHiddenTrump.trump]}`
            : 'Hidden trump'}
        </span>
      )}
      {showBlind && (
        <div className="blind-at-seat" title="Blind trump card (still in hand)">
          <PlayingCard card={g.blindTrumpCard!} size="sm" />
        </div>
      )}
    </div>
  )
}

function joinNames(list: string[]): string {
  if (list.length <= 1) return list[0] ?? 'a player'
  return `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/** Turns new game events into transient banners, the blind trump reveal, time's-up notices and the last-trick pause. */
function useEventEffects(roundNo: number, events: GameEvent[], names: Names, view: RoomView) {
  const [callBanner, setCallBanner] = useState<Banner | null>(null)
  const [autoNotice, setAutoNotice] = useState<{ key: number; text: string } | null>(null)
  const [reveal, setReveal] = useState<{ card: Card; seat: number } | null>(null)
  const [showLastTrick, setShowLastTrick] = useState(false)
  const seen = useRef<{ round: number; id: number } | null>(null)
  const forcedBid = view.rules.forcedBid
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})
  const g = view.game

  useEffect(() => {
    const lastId = events.at(-1)?.id ?? 0
    const prev = seen.current
    seen.current = { round: roundNo, id: lastId }
    if (!prev) return // first render (e.g. after a refresh): don't replay old events
    const fresh = events.filter((e) => prev.round !== roundNo || e.id > prev.id)
    if (fresh.length === 0) return

    const later = (key: string, ms: number, fn: () => void) => {
      clearTimeout(timers.current[key])
      timers.current[key] = setTimeout(fn, ms)
    }
    const teamOf = (seat: number) => names.team(teamOfSeat(seat))
    for (const e of fresh) {
      let text: string | null = null
      let tone: Banner['tone'] = 'big'
      switch (e.type) {
        case 'halfCourt': text = g?.variant === 'chagdi' ? `${names.label(e.seat)} (${teamOf(e.seat)}) called Half court - everyone plays`: `${names.label(e.seat)} (${teamOf(e.seat)}) called Half court - ${names.name(e.seat)} plays alone`
          break
        case 'fullCourt': text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Full court`; break
        case 'blindTrump': text = `${names.label(e.seat)} bid ${forcedBid} (compulsory) - blind trump`; break
        case 'trump':
          if (e.contractType === 'halfCourt') {
            text = g?.variant === 'chagdi' ? `Half court: everyone plays - ${trumpName(e.trump)}`: `Half court: ${names.name(e.seat)} plays alone - ${trumpName(e.trump)}`
          }
          else if (e.contractType === 'fullCourt') text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Full court - ${trumpName(e.trump)}`
          else if (e.forced) text = `${names.label(e.seat)} bid ${forcedBid} (compulsory) - chose ${trumpName(e.trump)}`
          else { text = `${names.label(e.seat)} chose ${trumpName(e.trump)} as trump`; tone = 'info' }
          break
        case 'trumpHidden':
          if (e.kept) text = `${names.label(e.seat)} called Full court - keeping the hidden trump`
          else if (e.contractType === 'halfCourt') {
            text = g?.variant === 'chagdi' ? 'Half court: everyone plays - trump is hidden': `Half court: ${names.name(e.seat)} plays alone - trump is hidden`
          }
          else if (e.contractType === 'fullCourt') {
            text = `${names.label(e.seat)} called Full court - new hidden trump`
          }
          else if (e.seat === g?.mySeat && g?.twentyEight?.myHiddenTrump?.card) {
            text = `You picked ${shortCard(g.twentyEight.myHiddenTrump.card)} as your hidden trump (face down)`
            tone = 'info'
          } else if (e.seat === g?.mySeat && g?.twentyEight?.myHiddenTrump) {
            text = `You chose ${trumpName(g.twentyEight.myHiddenTrump.trump)} as your hidden trump`
            tone = 'info'
          } else {
            text = `${names.label(e.seat)} set the hidden trump`
            tone = 'info'
          }
          break
        case 'trumpReveal':
          text = e.asked
            ? `${names.name(e.seat)} asked for trump: ${trumpName(e.trump)}`
            : `Trump revealed: ${trumpName(e.trump)}`
          break
        case 'kq':
          text = `${names.name(e.seat)} declared K-Q (${teamOf(e.seat)}) - target now ${e.target}`
          break
        case 'blindReveal':
          setReveal({ card: e.card, seat: e.seat })
          later('reveal', 3400, () => setReveal(null))
          break
        case 'trick': {
          const pauseMs = RULES.timing.trickPauseMs
          text = names.isMe(e.winner) ? 'You won the trick' : `${names.name(e.winner)} won the trick`
          tone = 'trick'
          setShowLastTrick(true)
          later('trick', pauseMs, () => setShowLastTrick(false))
          break
        }
        case 'timeout':
          setAutoNotice({ key: e.id + roundNo * 1000, text: `Time's up - ${TIMEOUT_TEXT[e.move]} ${joinNames(e.seats.map((s) => names.name(s)))}` })
          later('auto', 4000, () => setAutoNotice(null))
          break
      }
      if (text) {
        const durationMs = tone === 'trick' ? 1000 : 4000
        const banner = { key: e.id + roundNo * 1000, text, tone }
        setCallBanner(banner)
        later('banner', durationMs, () => setCallBanner(null))
      }
    }
  }, [roundNo, events, names, view.code, forcedBid])

  useEffect(() => () => { for (const t of Object.values(timers.current)) clearTimeout(t) }, [])

  return { callBanner, reveal, showLastTrick, autoNotice }
}