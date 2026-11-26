import { useState } from 'react'
import { type RoomView, RULES, type TeamId, otherTeam } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { bidCallText, contractLine } from '../game.ts'
import { type Names, formatDuration, timerLabel } from '../names.ts'
import { useNow } from '../useRoom.ts'
import { HistoryTable } from './HistoryTable.tsx'

interface Props {
  view: RoomView
  names: Names
  act: (a: ClientAction) => Promise<unknown>
  clockOffset: number
}

const TEAMS: TeamId[] = ['A', 'B']
/** Matches the CSS breakpoint where the sidebar drops below the table. */
const WIDE = '(min-width: 1081px)'

export function Sidebar({ view, names, act, clockOffset }: Props) {
  const g = view.game!
  const now = useNow(clockOffset, 15_000)
  const left = Math.max(0, view.expiresAt - now)
  const closingSoon = left <= RULES.expiryWarningMs
  const isHost = view.hostId === view.you
  const c = g.contract
  const line = contractLine(g, names)
  const needed = c ? (c.type === 'bid' ? c.bid! : g.totalTricks) : null
  // Secondary details start open on wide screens and collapsed on phones.
  const [open] = useState(() => typeof window === 'undefined' || window.matchMedia(WIDE).matches)

  function endGame() {
    if (window.confirm('End the game for everyone? Final team scores will be shown, then everyone returns to the lobby of this room.')) {
      void act({ type: 'endGame' })
    }
  }

  return (
    <aside className="sidebar">
      {closingSoon && (
        <div className="expiry-warning" role="alert">
          This room closes in {formatDuration(left)}. Final scores will be shown when it does.
        </div>
      )}

      <details className="panel secondary-info" open={open}>
        <summary>Round details</summary>
        <dl className="round-facts">
          <dt>Contract</dt>
          <dd>{line ?? 'Bidding…'}</dd>
          <dt>Tricks won</dt>
          <dd>
            {TEAMS.map((t) => `${view.teamNames[t]} ${g.tricksWon[t]}`).join(' · ')}
            {c && needed !== null && !g.twentyEight && (
              <div className="muted small">
                {view.teamNames[c.team]} needs {c.type === 'bid' ? needed : `all ${needed}`}
                {c.type !== 'bid' && `; ${view.teamNames[otherTeam(c.team)]} must win none`}
              </div>
            )}
          </dd>
          {g.twentyEight && (
            <>
              <dt>Card points</dt>
              <dd>{TEAMS.map((t) => `${view.teamNames[t]} ${g.twentyEight!.cardPoints[t]}`).join(' · ')}</dd>
              {g.twentyEight.target !== null && (
                <>
                  <dt>Target</dt>
                  <dd>
                    {g.twentyEight.target} points
                    {g.twentyEight.kq && <span className="muted small"> (K-Q by {names.name(g.twentyEight.kq.seat)})</span>}
                  </dd>
                </>
              )}
            </>
          )}
          <dt>Timer</dt>
          <dd>{timerLabel(view.settings)}</dd>
          <dt>Round</dt>
          <dd>#{g.roundNo} · dealer {names.label(g.dealer)}</dd>
          <dt>Room</dt>
          <dd>{view.code}</dd>
          <dt>Closes in</dt>
          <dd className={closingSoon ? 'warn-text' : ''}>{formatDuration(left)}</dd>
        </dl>
        {isHost && <button type="button" className="btn danger ghost full" onClick={endGame}>End game</button>}
      </details>

      {g.bids.length > 0 && (
        <section className="panel calls">
          <h3>Calls this round</h3>
          <ol>
            {g.bids.map((b, i) => (
              <li key={i}>
                <span className={`team-dot team-${b.seat % 2 === 0 ? 'A' : 'B'}`} />
                <span className="call-name">{names.label(b.seat)}</span>
                <span className="call-what">{bidCallText(b)}</span>
              </li>
            ))}
            {c?.type === 'fullCourt' && (
              <li>
                <span className={`team-dot team-${c.team}`} />
                <span className="call-name">{names.label(c.declarer)}</span>
                <span className="call-what">Full court</span>
              </li>
            )}
          </ol>
        </section>
      )}

      <section className="panel history">
        <h3>Score history</h3>
        <HistoryTable history={view.history} scoreResets={view.scoreResets} teamNames={view.teamNames} name={names.label} />
      </section>
    </aside>
  )
}
