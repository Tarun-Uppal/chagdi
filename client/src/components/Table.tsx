import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react'
import {
  type Card, type GameEvent, type RoomView, type TeamId, cardName, sortHand, suitOf, teamOfSeat, trumpName,
} from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { activeSeat, bidCallText, contractLine, turnBanner } from '../game.ts'
import { type Names, makeNames } from '../names.ts'
import { ActionPanel } from './ActionPanel.tsx'
import { HandSummary } from './HandSummary.tsx'
import { CardBack, PlayingCard } from './PlayingCard.tsx'
import { Sidebar } from './Sidebar.tsx'

interface Props {
  view: RoomView
  act: (a: ClientAction) => Promise<unknown>
  clockOffset: number
}

interface Banner { key: number; text: string; tone: 'big' | 'info' | 'trick' }

// Seat positions around the oval, relative to the viewer (0 = you, then clockwise).
const SEAT_POS: [number, number][] = [[50, 100], [6, 76], [6, 24], [50, 0], [94, 24], [94, 76]]
const TRICK_POS: [number, number][] = [[50, 70], [30, 60], [30, 36], [50, 28], [70, 36], [70, 60]]

export function Table({ view, act, clockOffset }: Props) {
  const g = view.game!
  const names = useMemo(() => makeNames(view), [view])
  const me = g.mySeat
  const rel = (seat: number) => (seat - me + 6) % 6
  const active = activeSeat(g)
  const paused = g.phase === 'paused'
  const disconnected = view.players.filter((p) => !p.connected)
  const banner = turnBanner(g, names)

  const { callBanner, reveal, showLastTrick } = useEventEffects(g.handNo, g.events, names, view)

  const legal = new Set(g.legalMoves)
  const myTurnToPlay = legal.size > 0
  const hand = sortHand(g.myHand)
  const [pending, setPending] = useState<Card | null>(null)

  async function play(card: Card) {
    if (pending) return
    setPending(card)
    await act({ type: 'play', card })
    setPending(null)
  }

  const trickToShow = g.trick.length > 0 ? g.trick : showLastTrick && g.lastTrick ? g.lastTrick.plays : []
  const trickWinner = g.trick.length === 0 && showLastTrick ? g.lastTrick?.winner ?? null : null
  const dealing = g.activePhase === 'dealing1' || g.activePhase === 'dealing2'
  const line = contractLine(g, names)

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
              <div className="turn-title">{banner.title}</div>
              <div className="turn-sub">{banner.subtitle}</div>
            </>
          )}
        </header>

        <div className="table-wrap">
          <div className={`table-oval ${paused ? 'is-paused' : ''}`}>
            <div className="felt" />

            {callBanner && (
              <div key={callBanner.key} className={`call-banner ${callBanner.tone}`} role="status">{callBanner.text}</div>
            )}

            {Array.from({ length: 6 }, (_, seat) => (
              <Seat
                key={seat}
                seat={seat}
                view={view}
                names={names}
                pos={SEAT_POS[rel(seat)]}
                top={[2, 3, 4].includes(rel(seat))}
                active={active === seat}
              />
            ))}

            <div className="table-center">
              {dealing && (
                <div className="deck-anim" aria-label="Dealing">
                  {[0, 1, 2].map((i) => <CardBack key={i} size="md" style={{ '--i': i } as CSSProperties} />)}
                </div>
              )}
              {!dealing && trickToShow.length === 0 && line && <div className="center-line">{line}</div>}
            </div>

            {trickToShow.map((p) => {
              const [x, y] = TRICK_POS[rel(p.seat)]
              return (
                <div
                  key={`${g.tricksPlayed}-${p.seat}-${p.card}`}
                  className={`trick-card ${trickWinner === p.seat ? 'winner' : ''} ${trickWinner !== null && trickWinner !== p.seat ? 'loser' : ''}`}
                  style={{ left: `${x}%`, top: `${y}%`, '--from-x': `${(SEAT_POS[rel(p.seat)][0] - x) * 3}px`, '--from-y': `${(SEAT_POS[rel(p.seat)][1] - y) * 3}px` } as CSSProperties}
                >
                  <PlayingCard card={p.card} size="sm" highlight={trickWinner === p.seat} />
                  <span className={`trick-label team-${teamOfSeat(p.seat)}`}>{names.label(p.seat)}</span>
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

        <section className={`my-hand ${myTurnToPlay ? 'my-turn' : ''}`} aria-label="Your hand">
          {hand.map((card) => {
            const dealIndex = g.myHand.indexOf(card)
            const isBlind = card === g.blindTrumpCard
            return (
              <PlayingCard
                key={`${g.handNo}-${card}`}
                card={card}
                size="lg"
                className="deal-in"
                style={{ animationDelay: `${(dealIndex % 4) * 110}ms` }}
                playable={legal.has(card) && !pending && !paused}
                dimmed={myTurnToPlay && !legal.has(card)}
                badge={isBlind ? 'Revealed trump' : undefined}
                onClick={() => play(card)}
              />
            )
          })}
          {hand.length === 0 && <div className="muted empty-hand">{dealing ? 'Dealing…' : 'No cards'}</div>}
        </section>

        {g.activePhase === 'handOver' && g.result && <HandSummary view={view} names={names} act={act} />}
      </div>

      <Sidebar view={view} names={names} act={act} clockOffset={clockOffset} />

    </main>
  )
}

function Seat({ seat, view, names, pos, top, active }: {
  seat: number
  view: RoomView
  names: Names
  pos: [number, number]
  /** Seats across the table show their name above their cards. */
  top: boolean
  active: boolean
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
      className={`seat team-${team} ${top ? 'seat-top' : ''} ${active ? 'active' : ''} ${isMe ? 'me' : ''} ${p && !p.connected ? 'offline' : ''}`}
      style={{ left: `${pos[0]}%`, top: `${pos[1]}%` }}
    >
      {!isMe && count > 0 && (
        <div className="backs" aria-label={`${count} cards`}>
          {Array.from({ length: Math.min(count, 8) }, (_, i) => (
            <CardBack key={`${g.handNo}-${i}`} className="deal-in" style={{ '--i': i, animationDelay: `${(i % 4) * 110}ms` } as CSSProperties} />
          ))}
          <span className="count">{count}</span>
        </div>
      )}
      <div className="seat-plate">
        {seat === g.dealer && <span className="dealer-chip" title="Dealer">D</span>}
        <span className="seat-name">{p?.username ?? '—'}{isMe && <span className="you"> (you)</span>}</span>
        {p && !p.connected && <span className="tag warn">disconnected</span>}
        <span className="seat-team">{names.team(team)}</span>
      </div>
      {bubble && <div className={`bubble ${isDeclarer ? 'declarer' : ''}`}>{bubble}</div>}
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

/** Turns new game events into transient banners, the blind trump reveal and the last-trick pause. */
function useEventEffects(handNo: number, events: GameEvent[], names: Names, view: RoomView) {
  const [callBanner, setCallBanner] = useState<Banner | null>(null)
  const [reveal, setReveal] = useState<{ card: Card; seat: number } | null>(null)
  const [showLastTrick, setShowLastTrick] = useState(false)
  const seen = useRef<{ hand: number; id: number } | null>(null)
  const timers = useRef<Record<string, ReturnType<typeof setTimeout>>>({})

  useEffect(() => {
    const lastId = events.at(-1)?.id ?? 0
    const prev = seen.current
    seen.current = { hand: handNo, id: lastId }
    if (!prev) return // first render (e.g. after a refresh): don't replay old events
    const fresh = events.filter((e) => prev.hand !== handNo || e.id > prev.id)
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
        case 'halfCourt': text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Half court`; break
        case 'fullCourt': text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Full court`; break
        case 'blindTrump': text = `${names.label(e.seat)} bid 5 (compulsory) - blind trump`; break
        case 'trump':
          if (e.contractType === 'halfCourt') text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Half court - ${trumpName(e.trump)}`
          else if (e.contractType === 'fullCourt') text = `${names.label(e.seat)} (${teamOf(e.seat)}) called Full court - ${trumpName(e.trump)}`
          else if (e.forced) text = `${names.label(e.seat)} bid 5 (compulsory) - chose ${trumpName(e.trump)}`
          else { text = `${names.label(e.seat)} chose ${trumpName(e.trump)} as trump`; tone = 'info' }
          break
        case 'blindReveal':
          setReveal({ card: e.card, seat: e.seat })
          later('reveal', 3400, () => setReveal(null))
          break
        case 'trick':
          text = names.isMe(e.winner) ? 'You won the trick' : `${names.name(e.winner)} won the trick`
          tone = 'trick'
          setShowLastTrick(true)
          later('trick', 1800, () => setShowLastTrick(false))
          break
      }
      if (text) {
        const banner = { key: e.id + handNo * 1000, text, tone }
        setCallBanner(banner)
        later('banner', tone === 'trick' ? 1800 : 3500, () => setCallBanner(null))
      }
    }
  }, [handNo, events, names, view.code])

  useEffect(() => () => { for (const t of Object.values(timers.current)) clearTimeout(t) }, [])

  return { callBanner, reveal, showLastTrick }
}
