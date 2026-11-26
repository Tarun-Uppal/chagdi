import { useState } from 'react'
import { RULES, type RoomView, SUITS, SUIT_SYMBOLS, type Trump, trumpName } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import type { Names } from '../names.ts'
import { ActionPanel28 } from './ActionPanel28.tsx'

interface Props {
  view: RoomView
  names: Names
  act: (a: ClientAction) => Promise<unknown>
}

/** The controls for whatever the viewer has to do right now. */
export function ActionPanel({ view, names, act }: Props) {
  const g = view.game!
  const m = view.rules
  const me = g.mySeat
  const paused = g.phase === 'paused'
  const phase = g.activePhase
  const myTurn = g.currentTurn === me
  const iDeclare = g.contract?.declarer === me
  const [busy, setBusy] = useState(false)
  const [dealerPicking, setDealerPicking] = useState(false)

  const send = async (a: ClientAction) => {
    setBusy(true)
    await act(a)
    setBusy(false)
  }
  const disabled = busy || paused

  if (phase === 'bidding' && myTurn) {
    return (
      <section className="action-panel">
        <h4>{g.forcedDealerTurn ? 'Everyone passed: you must bid' : `Your bid${g.highestBid ? ` (highest so far: ${g.highestBid})` : ''}`}</h4>
        <div className="btn-row">
          {g.forcedDealerTurn ? (
            <button type="button" className="btn primary" disabled={disabled} onClick={() => send({ type: 'bid', amount: m.forcedBid })}>
              Bid {m.forcedBid} (compulsory)
            </button>
          ) : (
            g.validBids.map((n) => (
              <button key={n} type="button" className="btn bid-btn" disabled={disabled} onClick={() => send({ type: 'bid', amount: n })}>
                {n}
              </button>
            ))
          )}
          <button type="button" className="btn accent" disabled={disabled} onClick={() => send({ type: 'halfCourt' })}>
            Half court
          </button>
          {!g.forcedDealerTurn && (
            <button type="button" className="btn ghost" disabled={disabled} onClick={() => send({ type: 'pass' })}>Pass</button>
          )}
        </div>
      </section>
    )
  }

  // 28 shares bidding with Chagdi; trump choice, play extras and the full court call are its own.
  if (g.variant === 'twentyEight') return <ActionPanel28 view={view} names={names} send={send} disabled={disabled} />

  if (phase === 'dealerTrumpMode' && iDeclare) {
    return (
      <section className="action-panel">
        <h4>You bid {m.forcedBid} (compulsory). How should trump be set?</h4>
        {dealerPicking ? (
          <TrumpPicker options={SUITS} disabled={disabled} onConfirm={(t) => send({ type: 'chooseTrump', trump: t })}
            onCancel={() => setDealerPicking(false)} />
        ) : (
          <div className="btn-row">
            <button type="button" className="btn primary" disabled={disabled} onClick={() => setDealerPicking(true)}>Choose trump</button>
            <button type="button" className="btn accent" disabled={disabled} onClick={() => send({ type: 'blindTrump' })}>Blind trump</button>
          </div>
        )}
        <p className="muted small">Blind trump: after the second deal, one of your {m.cardsPerDeal} new cards is picked at random and shown to everyone. Its suit is trump.</p>
      </section>
    )
  }

  if (phase === 'chooseTrump' && iDeclare) {
    return (
      <section className="action-panel">
        <h4>You won the bid with {g.contract!.bid}. Choose trump.</h4>
        <TrumpPicker options={SUITS} disabled={disabled} onConfirm={(t) => send({ type: 'chooseTrump', trump: t })} />
      </section>
    )
  }

  if ((phase === 'halfCourtTrump' || phase === 'fullCourtTrump') && iDeclare) {
    const half = phase === 'halfCourtTrump'
    return (
      <section className="action-panel">
        <h4>{half ? `Half court: you play alone for your team and must win all ${m.halfCourtTricks} tricks yourself.` : `Full court: your team must win all ${m.fullCourtTricks} tricks.`} Choose trump.</h4>
        <TrumpPicker
          options={[...SUITS, 'none']}
          initial={half ? undefined : g.trump ?? undefined}
          disabled={disabled}
          onConfirm={(t) => send({ type: 'chooseTrump', trump: t })}
        />
        {!half && g.trump && <p className="muted small">Current trump is {trumpName(g.trump)}. Keep it, change it, or play with no trump.</p>}
      </section>
    )
  }

  if (phase === 'fullCourtCall') {
    const heading = `Full court? Win all ${m.fullCourtTricks} tricks for +${RULES.scores.fullCourt.made} (or lose ${-RULES.scores.fullCourt.failed}). First to call gets it.`
    return <FullCourtCall view={view} names={names} send={send} disabled={disabled} heading={heading} />
  }

  return null
}

function TrumpPicker({ options, initial, disabled, onConfirm, onCancel }: {
  options: readonly Trump[]
  initial?: Trump
  disabled: boolean
  onConfirm: (t: Trump) => void
  onCancel?: () => void
}) {
  const [choice, setChoice] = useState<Trump | null>(initial ?? null)
  return (
    <div className="trump-picker">
      <div className="btn-row">
        {options.map((t) => (
          <button
            key={t}
            type="button"
            className={`btn suit-btn ${t === 'H' || t === 'D' ? 'red' : ''} ${choice === t ? 'selected' : ''}`}
            aria-pressed={choice === t}
            onClick={() => setChoice(t)}
          >
            {t === 'none' ? 'No trump' : <><span className="suit-sym">{SUIT_SYMBOLS[t]}</span> {trumpName(t)}</>}
          </button>
        ))}
      </div>
      <div className="btn-row">
        <button type="button" className="btn primary" disabled={disabled || choice === null} onClick={() => choice && onConfirm(choice)}>
          {choice === null ? 'Pick a trump' : `Confirm ${trumpName(choice)}`}
        </button>
        {onCancel && <button type="button" className="btn ghost" onClick={onCancel}>Back</button>}
      </div>
    </div>
  )
}

/** Everyone answers at once: Full court or No full court. */
export function FullCourtCall({ view, names, send, disabled, heading }: {
  view: RoomView
  names: Names
  send: (a: ClientAction) => Promise<void>
  disabled: boolean
  heading: string
}) {
  const g = view.game!
  const declined = g.fullCourtDeclines.includes(g.mySeat)
  return (
    <section className="action-panel full-court">
      <h4>{heading}</h4>
      <div className="btn-row">
        <button type="button" className="btn accent big" disabled={disabled || declined} onClick={() => send({ type: 'fullCourt' })}>
          Full court
        </button>
        <button type="button" className="btn ghost big" disabled={disabled || declined} onClick={() => send({ type: 'noFullCourt' })}>
          No full court
        </button>
      </div>
      <ul className="answers">
        {Array.from({ length: view.playerCount }, (_, seat) => {
          const done = g.fullCourtDeclines.includes(seat)
          return (
            <li key={seat} className={done ? 'done' : 'pending'}>
              <span className="mark">{done ? '✓' : '…'}</span>
              {names.label(seat)}
              <span className="muted small">{done ? 'No full court' : 'deciding'}</span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
