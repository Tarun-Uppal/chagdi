import type { RoundRecord, TeamId } from '../../../shared/game/index.ts'
import { contractText, recordTrump } from '../names.ts'

interface Props {
  history: RoundRecord[]
  teamNames: Record<TeamId, string>
  /** Seat → display name. */
  name: (seat: number) => string
}

export function HistoryTable({ history, teamNames, name }: Props) {
  if (history.length === 0) return <p className="muted small">No rounds played yet.</p>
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
          {history.slice().reverse().map((h) => (
            <tr key={h.roundNo}>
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
          ))}
        </tbody>
      </table>
    </div>
  )
}
