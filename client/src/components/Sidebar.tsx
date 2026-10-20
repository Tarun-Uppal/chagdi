import { type RoomView, RULES, type TeamId, otherTeam } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { bidCallText, contractLine } from '../game.ts'
import { type Names, formatDuration, trumpLabel } from '../names.ts'
import { useNow } from '../useRoom.ts'
import { HistoryTable } from './HistoryTable.tsx'

interface Props {
  view: RoomView
  names: Names
  act: (a: ClientAction) => Promise<unknown>
  clockOffset: number
}

const TEAMS: TeamId[] = ['A', 'B']

export function Sidebar({ view, names, act, clockOffset }: Props) {
  const g = view.game!
  const now = useNow(clockOffset, 15_000)
  const left = Math.max(0, view.expiresAt - now)
  const closingSoon = left <= RULES.expiryWarningMs
  const isHost = view.hostId === view.you
  const c = g.contract
  const line = contractLine(g, names)
  const needed = c ? (c.type === 'bid' ? c.bid! : g.totalTricks) : null

  function endRoom() {
    if (window.confirm('End the room for everyone? Final team scores will be shown and the room will be deleted.')) {
      void act({ type: 'endRoom' })
    }
  }

  return (
    <aside className="sidebar">
      {closingSoon && (
        <div className="expiry-warning" role="alert">
          This room closes in {formatDuration(left)}. Final scores will be shown when it does.
        </div>
      )}

      <section className="panel scoreboard">
        <div className="score-teams">
          {TEAMS.map((t) => (
            <div key={t} className={`score-team team-${t}`}>
              <div className="score-head">
                <span className="score-name">{view.teamNames[t]}</span>
                <span className="score-value">{view.scores[t]}</span>
              </div>
              <ul className="score-players">
                {view.players.filter((p) => p.team === t).map((p) => (
                  <li key={p.id}>
                    {p.username}
                    {p.id === view.you && <span className="you"> (you)</span>}
                    {!p.connected && <span className="tag warn">disconnected</span>}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>

        <dl className="hand-facts">
          <dt>Hand</dt>
          <dd>#{g.handNo} · dealer {names.label(g.dealer)}</dd>
          <dt>Trump</dt>
          <dd>
            {g.blindTrump && !g.trump ? 'Blind (revealed after the deal)' : trumpLabel(g.trump)}
            {g.blindTrump && g.trump && ' (blind)'}
          </dd>
          <dt>Contract</dt>
          <dd>{line ?? 'Bidding…'}</dd>
          <dt>Tricks</dt>
          <dd>
            {TEAMS.map((t) => `${view.teamNames[t]} ${g.tricksWon[t]}`).join(' · ')}
            {c && needed !== null && (
              <div className="muted small">
                {view.teamNames[c.team]} needs {c.type === 'bid' ? needed : `all ${needed}`}
                {c.type !== 'bid' && `; ${view.teamNames[otherTeam(c.team)]} must win none`}
              </div>
            )}
          </dd>
          <dt>Room</dt>
          <dd className={closingSoon ? 'warn-text' : ''}>{view.code} · closes in {formatDuration(left)}</dd>
        </dl>

        {isHost && <button type="button" className="btn danger ghost full" onClick={endRoom}>End room</button>}
      </section>

      {g.bids.length > 0 && (
        <section className="panel calls">
          <h3>Calls this hand</h3>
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
        <HistoryTable history={view.history} teamNames={view.teamNames} name={names.label} />
      </section>
    </aside>
  )
}
