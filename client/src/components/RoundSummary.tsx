import { type RoomView, otherTeam } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { earlyEndReason } from '../game.ts'
import { type Names, contractText, shortCard, trumpLabel } from '../names.ts'

interface Props {
  view: RoomView
  names: Names
  act: (a: ClientAction) => Promise<unknown>
}

export function RoundSummary({ view, names, act }: Props) {
  const g = view.game!
  const m = view.rules
  const r = g.result!
  const iAmReady = g.ready.includes(g.mySeat)
  const forced = g.contract?.forced ?? false
  const target = r.cardPoints && r.target !== null
    ? `${r.target} of 28 points${r.kq ? ` (K-Q by ${names.name(r.kq.seat)})` : ''}`
    : r.contractType === 'bid'
      ? `${r.bid} of ${m.tricksPerRound} tricks`
      : `all ${r.contractType === 'halfCourt' ? m.halfCourtTricks : m.fullCourtTricks} tricks${r.cardPoints ? ' (playing alone)' : ''}`
  const early = earlyEndReason(r, names.team)
  const seats = Array.from({ length: view.playerCount }, (_, s) => s)

  return (
    <div className="modal-backdrop">
      <div className="modal round-summary" role="dialog" aria-labelledby="round-summary-title">
        <h2 id="round-summary-title">Round {g.roundNo} {r.made ? 'made' : 'failed'}</h2>
        <div className={`result-badge ${r.made ? 'made' : 'failed'}`}>
          {names.team(r.team)} {r.points > 0 ? `+${r.points}` : r.points}
        </div>
        {early && <p className="early-end">{early}</p>}
        <dl className="summary-grid">
          <dt>Contract</dt>
          <dd>
            {contractText(r.contractType, r.bid, forced)}
            {r.replacedBid !== null && <span className="muted small"> (replaced a bid of {r.replacedBid}, not scored)</span>}
          </dd>
          <dt>Declarer</dt>
          <dd>{names.label(r.declarer)} · {names.team(r.team)}</dd>
          <dt>Needed</dt>
          <dd>{target}</dd>
          <dt>Trump</dt>
          <dd>{trumpLabel(r.trump)}{r.blindTrumpCard && ` (blind, from ${shortCard(r.blindTrumpCard)})`}</dd>
          {r.cardPoints && (
            <>
              <dt>Card points</dt>
              <dd>{names.team('A')} {r.cardPoints.A} · {names.team('B')} {r.cardPoints.B}</dd>
            </>
          )}
          <dt>Tricks won</dt>
          <dd>
            {names.team('A')} {r.tricksWon.A} · {names.team('B')} {r.tricksWon.B}
          </dd>
          <dt>Points</dt>
          <dd>
            {r.points > 0 ? '+' : ''}{r.points} to {names.team(r.team)} · {names.team(otherTeam(r.team))} unchanged
          </dd>
        </dl>
        <div className="totals">
          {(['A', 'B'] as const).map((t) => (
            <div key={t} className={`total team-${t}`}>
              <span>{names.team(t)}</span>
              <strong>{view.scores[t]}</strong>
            </div>
          ))}
        </div>
        <button type="button" className="btn primary big" disabled={iAmReady || g.phase === 'paused'} onClick={() => act({ type: 'ready' })}>
          {iAmReady ? 'Waiting for others…' : 'Ready'}
        </button>
        <p className="muted small">
          {g.ready.length} / {view.playerCount} ready
          {g.ready.length < view.playerCount && `: waiting for ${
            seats.filter((s) => !g.ready.includes(s)).map((s) => names.label(s)).join(', ')
          }`}
        </p>
      </div>
    </div>
  )
}
