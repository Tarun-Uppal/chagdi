import { useState } from 'react'
import {
  type Card, type RoomView, SUIT_SYMBOLS, TWENTY_EIGHT, rankValue28, sortHand, suitOf, trumpName,
} from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { type Names, shortCard } from '../names.ts'
import { FullCourtCall } from './ActionPanel.tsx'
import { PlayingCard } from './PlayingCard.tsx'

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
    const half = phase === 'halfCourtTrump'
    return (
      <section className="action-panel">
        <h4>
          {half
            ? `Half court: you play alone against both opponents and must win all ${view.rules.halfCourtTricks} tricks.`
            : `You won the bid with ${g.contract!.bid}.`}{' '}
          Pick your hidden trump.
        </h4>
        <HiddenTrumpPicker hand={g.myHand} disabled={disabled} onConfirm={(trump, card) => send({ type: 'chooseTrump', trump, card })} />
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
        <p className="muted small">Or place a different card face down, or play with no trump:</p>
        <HiddenTrumpPicker hand={g.myHand} disabled={disabled} onConfirm={(trump, card) => send({ type: 'chooseTrump', trump, card })} />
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

/** Choose a card to place face down as trump (its suit is trump), or no trump. */
function HiddenTrumpPicker({ hand, disabled, onConfirm }: {
  hand: Card[]
  disabled: boolean
  onConfirm: (trump: 'S' | 'H' | 'D' | 'C' | 'none', card?: Card) => void
}) {
  const [choice, setChoice] = useState<Card | 'none' | null>(null)
  return (
    <div className="trump-picker">
      <div className="btn-row hidden-trump-cards">
        {sortHand(hand, rankValue28).map((card) => (
          <PlayingCard
            key={card}
            card={card}
            size="md"
            playable
            highlight={choice === card}
            onClick={() => setChoice(card)}
          />
        ))}
        <button type="button" className={`btn suit-btn ${choice === 'none' ? 'selected' : ''}`} aria-pressed={choice === 'none'} onClick={() => setChoice('none')}>
          No trump
        </button>
      </div>
      <div className="btn-row">
        <button
          type="button"
          className="btn primary"
          disabled={disabled || choice === null}
          onClick={() => choice && (choice === 'none' ? onConfirm('none') : onConfirm(suitOf(choice), choice))}
        >
          {choice === null ? 'Pick a card or No trump'
            : choice === 'none' ? 'Play with no trump'
              : `Place ${shortCard(choice)} face down (trump: ${trumpName(suitOf(choice))})`}
        </button>
      </div>
      <p className="muted small">Trump stays hidden until a player who can't follow suit asks for it.</p>
    </div>
  )
}
