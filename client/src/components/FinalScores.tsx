import type { RoomClosed } from '../../../shared/protocol.ts'
import { HistoryTable } from './HistoryTable.tsx'

export function FinalScores({ info, onDone }: { info: RoomClosed; onDone: () => void }) {
  const { scores, teamNames } = info
  const leader = scores.A === scores.B ? null : scores.A > scores.B ? 'A' : 'B'
  const name = (seat: number) => info.players.find((p) => p.seat === seat)?.username ?? `Seat ${seat + 1}`

  return (
    <main className="final">
      <section className="panel final-card">
        <h1>{info.reason === 'expired' ? 'The room has expired' : 'The host ended the room'}</h1>
        <p className="muted">Room {info.code} · {info.history.length} hand{info.history.length === 1 ? '' : 's'} played</p>
        <div className="totals big">
          {(['A', 'B'] as const).map((t) => (
            <div key={t} className={`total team-${t} ${leader === t ? 'leader' : ''}`}>
              <span>{teamNames[t]}</span>
              <strong>{scores[t]}</strong>
              <small>{info.players.filter((p) => p.team === t).map((p) => p.username).join(', ')}</small>
            </div>
          ))}
        </div>
        <p className="final-verdict">{leader ? `${teamNames[leader]} finished ahead` : 'The teams finished level'}</p>
        <button type="button" className="btn primary big" onClick={onDone}>Back to home</button>
      </section>
      {info.history.length > 0 && (
        <section className="panel history">
          <h3>Score history</h3>
          <HistoryTable history={info.history} teamNames={teamNames} name={name} />
        </section>
      )}
    </main>
  )
}
