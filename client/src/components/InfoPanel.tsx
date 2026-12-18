import { type RoomView, SUIT_SYMBOLS, type TeamId, isSuit, suitOf, trumpName } from '../../../shared/game/index.ts'
import { type Names, shortCard } from '../names.ts'

const TEAMS: TeamId[] = ['A', 'B']

/** The four things a player looks at most: suit led, trump, the round's running totals, and who led the trick. */
export function InfoPanel({ view, names }: { view: RoomView; names: Names }) {
  const g = view.game!
  const lead = g.trick[0] ?? null
  const ledSuit = lead ? suitOf(lead.card) : null
  const trump = g.trump
  const t28 = g.twentyEight
  const mine = t28?.myHiddenTrump ?? null

  return (
    <section className="info-panel" aria-label="Trick and round totals">
      <div className="info-tile">
        <span className="info-label">{g.temporaryTrump ? 'Current suit (temporary trump)' : 'Current suit'}</span>
        <span className={`info-value suit-value ${ledSuit === 'H' || ledSuit === 'D' ? 'red' : ''}`}>
          {ledSuit ? <><span className="info-sym">{SUIT_SYMBOLS[ledSuit]}</span> {trumpName(ledSuit)}</> : '-'}
        </span>
      </div>

      <div className="info-tile">
        <span className="info-label">Trump</span>
        <span className={`info-value suit-value ${trump === 'H' || trump === 'D' || (t28?.trumpHidden && (mine?.trump === 'H' || mine?.trump === 'D')) ? 'red' : ''}`}>
          {t28?.trumpHidden
            ? (
              <>
                Hidden
                {mine && (
                  <span className="muted small hidden-mine">
                    yours:{' '}
                    {mine.card
                      ? `${shortCard(mine.card)} (${isSuit(mine.trump) ? SUIT_SYMBOLS[mine.trump] : ''})`
                      : !isSuit(mine.trump)
                        ? 'No trump'
                        : `${SUIT_SYMBOLS[mine.trump]} ${trumpName(mine.trump)}`}
                  </span>
                )}
              </>
            )
            : trump === null
            ? (g.blindTrump ? 'Blind (after the deal)' : 'Not chosen')
            : trump === 'none'
              ? 'No trump'
              : <><span className="info-sym">{SUIT_SYMBOLS[trump]}</span> {trumpName(trump)}</>}
          {g.blindTrump && trump !== null && <span className="tag blind-tag">blind</span>}
        </span>
      </div>

      <div className="info-tile score-tile">
        <span className="info-label">{t28 ? 'Card points' : 'Tricks won'}</span>
        <span className="info-scores">
          {TEAMS.map((t) => (
            <span key={t} className={`info-score team-${t}`}>
              <span className="info-team">{view.teamNames[t]}</span>
              <strong>{t28 ? t28.cardPoints[t] : g.tricksWon[t]}</strong>
            </span>
          ))}
        </span>
      </div>

      <div className="info-tile">
        <span className="info-label">Led this trick</span>
        <span className="info-value">{lead ? names.label(lead.seat) : '-'}</span>
      </div>
    </section>
  )
}
