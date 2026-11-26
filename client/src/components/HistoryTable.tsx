import type { RoundRecord, ScoreReset, TeamId } from '../../../shared/game/index.ts'
import { contractText, recordTrump } from '../names.ts'

interface Props {
  history: RoundRecord[]
  /** Where the host reset the score; drawn as marker rows between rounds. */
  scoreResets?: ScoreReset[]
  teamNames: Record<TeamId, string>
  /** Seat → display name. */
  name: (seat: number) => string
}

type Row = { kind: 'round'; round: RoundRecord } | { kind: 'reset'; reset: ScoreReset; index: number }

export function HistoryTable({ history, scoreResets = [], teamNames, name }: Props) {
  if (history.length === 0 && scoreResets.length === 0) return <p className="muted small">No rounds played yet.</p>
  // Chronological: each reset goes after the rounds recorded before it. Shown newest first.
  const rows: Row[] = []
  for (let i = 0; i <= history.length; i++) {
    scoreResets.forEach((reset, index) => { if (reset.afterRounds === i) rows.push({ kind: 'reset', reset, index }) })
    if (i < history.length) rows.push({ kind: 'round', round: history[i] })
  }
  return (
    <div className="history-scroll">
      <table className="history-table">
        <thead>
          <tr>
            <th>#</th>
            <th>Dealer</th>
            <th>Contract</th>
            <th>Declarer</th>
            <th>Trump</th>
            <th>Result</th>
            <th className="num team-A">{teamNames.A}</th>
            <th className="num team-B">{teamNames.B}</th>
          </tr>
        </thead>
        <tbody>
          {rows.reverse().map((row) => row.kind === 'reset' ? (
            <tr key={`reset-${row.index}`} className="reset-row">
              <td colSpan={6}>Score reset by {row.reset.byName}</td>
              <td className="num">0</td>
              <td className="num">0</td>
            </tr>
          ) : (
            <RoundRow key={row.round.roundNo} h={row.round} teamNames={teamNames} name={name} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function RoundRow({ h, teamNames, name }: { h: RoundRecord; teamNames: Record<TeamId, string>; name: (seat: number) => string }) {
  return (
    <tr>
      <td>{h.roundNo}</td>
      <td>{name(h.dealer)}</td>
      <td>
        {contractText(h.contractType, h.bid)}
        {h.replacedBid !== null && <span className="muted"> (over bid {h.replacedBid})</span>}
      </td>
      <td>{name(h.declarer)} <span className="muted">({teamNames[h.team]})</span></td>
      <td>{recordTrump(h)}</td>
      <td className={h.made ? 'made' : 'failed'}>
        {h.made ? 'Made' : 'Failed'} {h.points > 0 ? `+${h.points}` : h.points}
        {h.endedEarly && <span className="muted" title="Ended early: the bid could no longer be made"> (early)</span>}
      </td>
      <td className="num">{h.totals.A}</td>
      <td className="num">{h.totals.B}</td>
    </tr>
  )
}
