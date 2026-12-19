import { useState } from 'react'
import {
  type RoomView, SUITS, SUIT_SYMBOLS, type Trump, TWENTY_EIGHT, trumpName,
} from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import type { Names } from '../names.ts'
import { FullCourtCall } from './ActionPanel.tsx'
import { CardBack } from './PlayingCard.tsx'

interface Props {
  view: RoomView
  names: Names
  send: (a: ClientAction) => Promise<void>
  disabled: boolean
}

/** 28's own controls: the hidden trump, asking for trump, K-Q, and the full court call. */
export function ActionPanel28({ view, names, send, disabled }: Props) {
  const g = view.game!
  const t = g.twentyEight!
  const phase = g.activePhase
  const iDeclare = g.contract?.declarer === g.mySeat
  const { scores, totalPoints } = TWENTY_EIGHT

  if ((phase === 'chooseTrump' || phase === 'halfCourtTrump') && iDeclare) {
    return (
      <section className="action-panel">
        <HiddenTrumpPicker
          disabled={disabled}
          canPickBlind={phase === 'chooseTrump'}
          onConfirmSuit={(trump) => send({ type: 'chooseTrump', trump })}
          onConfirmBlind={(cardIndex) => send({ type: 'blindTrump', cardIndex })}
        />
      </section>
    )
  }

  if (phase === 'fullCourtTrump' && iDeclare) {
    return (
      <section className="action-panel">
        <h4>Full court: collect all {totalPoints} points for +{scores.fullCourt.made}. Keep the hidden trump or choose a new one.</h4>
        <div className="btn-row">
          <button type="button" className="btn primary" disabled={disabled} onClick={() => send({ type: 'keepTrump' })}>
            Keep the hidden trump
          </button>
        </div>
        <p className="muted small">Or choose a new trump suit, or play with no trump:</p>
        <HiddenTrumpPicker
          disabled={disabled}
          canPickBlind={false}
          onConfirmSuit={(trump) => send({ type: 'chooseTrump', trump })}
        />
      </section>
    )
  }

  if (phase === 'fullCourtCall') {
    const heading = `Full court? Collect all ${totalPoints} points for +${scores.fullCourt.made} (or lose ${-scores.fullCourt.failed}). The caller may change the trump. First to call gets it.`
    return <FullCourtCall view={view} names={names} send={send} disabled={disabled} heading={heading} />
  }

  if ((phase === 'playing' || phase === 'halfCourtPlay') && (t.canRevealTrump || t.mustTrump || t.canDeclareKQ)) {
    const bidding = g.contract && g.contract.team === (g.mySeat % 2 === 0 ? 'A' : 'B')
    return (
      <section className="action-panel">
        {t.canRevealTrump && (
          <>
            <h4>You can't follow suit. Ask for the hidden trump, or just play any card.</h4>
            <div className="btn-row">
              <button type="button" className="btn accent" disabled={disabled} onClick={() => send({ type: 'revealTrump' })}>
                Ask for trump
              </button>
            </div>
            <p className="muted small">If you ask, trump is shown to everyone and you must play a trump if you have one.</p>
          </>
        )}
        {t.mustTrump && g.trump && <h4>You asked for trump ({trumpName(g.trump)}): play a trump.</h4>}
        {t.canDeclareKQ && g.trump && g.trump !== 'none' && (
          <div className="btn-row">
            <button type="button" className="btn primary" disabled={disabled} onClick={() => send({ type: 'declareKQ' })}>
              Declare K-Q of {SUIT_SYMBOLS[g.trump]} ({bidding ? 'target -' : 'target +'}{TWENTY_EIGHT.kqAdjust})
            </button>
          </div>
        )}
      </section>
    )
  }

  return null
}

const TRUMP_OPTIONS: readonly Trump[] = [...SUITS, 'none']

/** 28: choose trump from the 5 suit options, or pick blind from the next 4 cards. */
function HiddenTrumpPicker({
  disabled,
  canPickBlind = false,
  onConfirmSuit,
  onConfirmBlind,
}: {
  disabled: boolean
  canPickBlind?: boolean
  onConfirmSuit: (trump: Trump) => void
  onConfirmBlind?: (cardIndex: number) => void
}) {
  const [selectedSuit, setSelectedSuit] = useState<Trump | null>(null)
  const [blindIndex, setBlindIndex] = useState<number | null>(null)

  return (
    <div className="trump-picker">
      <div className="btn-row">
        {TRUMP_OPTIONS.map((t) => (
          <button
            key={t}
            type="button"
            className={`btn suit-btn ${t === 'H' || t === 'D' ? 'red' : ''} ${selectedSuit === t ? 'selected' : ''}`}
            aria-pressed={selectedSuit === t}
            onClick={() => {
              setSelectedSuit(t)
              setBlindIndex(null)
            }}
          >
            {t === 'none' ? 'No trump' : <><span className="suit-sym">{SUIT_SYMBOLS[t]}</span> {trumpName(t)}</>}
          </button>
        ))}
      </div>

      {canPickBlind && (
        <>
          <p className="muted small" style={{ margin: '12px 0 6px' }}>
            Or pick from your next 4 cards face down:
          </p>
          <div className="btn-row blind-cards-row">
            {[0, 1, 2, 3].map((idx) => (
              <button
                key={idx}
                type="button"
                className={`card-choice-btn ${blindIndex === idx ? 'selected' : ''}`}
                onClick={() => {
                  setBlindIndex(idx)
                  setSelectedSuit(null)
                }}
                aria-label={`Face-down card ${idx + 1}`}
                aria-pressed={blindIndex === idx}
              >
                <CardBack size="md" />
                <span className="card-choice-label">Card {idx + 1}</span>
              </button>
            ))}
          </div>
        </>
      )}

      <div className="btn-row" style={{ marginTop: '12px' }}>
        <button
          type="button"
          className="btn primary"
          disabled={disabled || (selectedSuit === null && blindIndex === null)}
          onClick={() => {
            if (selectedSuit !== null) {
              onConfirmSuit(selectedSuit)
            } else if (blindIndex !== null && onConfirmBlind) {
              onConfirmBlind(blindIndex)
            }
          }}
        >
          {selectedSuit !== null
            ? `Set trump: ${trumpName(selectedSuit)}`
            : blindIndex !== null
              ? `Pick Card ${blindIndex + 1} face down`
              : 'Choose a suit or pick from next 4 cards'}
        </button>
      </div>
      <p className="muted small">Trump stays hidden until a player who can't follow suit asks for it.</p>
    </div>
  )
}
