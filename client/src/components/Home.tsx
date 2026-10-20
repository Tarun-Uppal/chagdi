import { type FormEvent, useRef, useState } from 'react'
import { RULES, cleanUsername, usernameError } from '../../../shared/game/index.ts'
import type { Outcome, Session } from '../../../shared/protocol.ts'
import { api, storage } from '../api.ts'

interface Props {
  notice: string | null
  onEnter: (session: Session, outcome: Outcome) => void
}

export function Home({ notice, onEnter }: Props) {
  const [username, setUsername] = useState(storage.username)
  const [code, setCode] = useState(() => new URLSearchParams(window.location.search).get('room')?.toUpperCase() ?? '')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)
  const fromLink = Boolean(new URLSearchParams(window.location.search).get('room'))

  const name = cleanUsername(username)
  const nameProblem = usernameError(name)

  async function go(kind: 'create' | 'join', e?: FormEvent) {
    e?.preventDefault()
    if (nameProblem) {
      setError(nameProblem)
      nameRef.current?.focus()
      return
    }
    if (kind === 'join' && code.trim().length === 0) {
      setError('Enter the room code you were given')
      return
    }
    setBusy(true)
    setError(null)
    storage.setUsername(name)
    const res = kind === 'create' ? await api.create(name) : await api.join(code.trim().toUpperCase(), name)
    setBusy(false)
    if (res.ok) return onEnter(res.session, res.outcome)
    setError(res.error)
    if (res.code === 'NAME_TAKEN' || res.code === 'BAD_NAME') {
      nameRef.current?.focus()
      nameRef.current?.select()
    }
  }

  return (
    <main className="home">
      <header className="home-head">
        <div className="logo" aria-hidden>
          <span className="red">♥</span>♠<span className="red">♦</span>♣
        </div>
        <h1>Chaggdi</h1>
        <p className="muted">Six players, two teams of three, one deck without the 2s.</p>
      </header>

      <form className="panel home-form" onSubmit={(e) => go(fromLink || code ? 'join' : 'create', e)}>
        {notice && <p className="notice">{notice}</p>}
        <label className="field">
          <span>Your username</span>
          <input
            ref={nameRef}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            maxLength={RULES.username.max + 4}
            placeholder={`${RULES.username.min}-${RULES.username.max} characters`}
            autoFocus
            autoComplete="nickname"
          />
        </label>

        <div className="home-actions">
          <button type="button" className="btn primary" disabled={busy} onClick={() => go('create')}>
            Create room
          </button>
          <div className="or">or</div>
          <div className="join-row">
            <input
              className="code-input"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
              placeholder="Room code"
              maxLength={RULES.roomCodeLength}
              aria-label="Room code"
            />
            <button type="button" className="btn" disabled={busy} onClick={() => go('join')}>
              Join with code
            </button>
          </div>
        </div>

        {error && <p className="error" role="alert">{error}</p>}
      </form>

      <details className="panel rules-summary">
        <summary>How to play</summary>
        <ul>
          <li>Teams of 3 sit alternately. All points belong to the team.</li>
          <li>4 cards each, then one round of bidding: 5-8 tricks, Half court, or pass. If everyone passes, the dealer must bid 5 (or Half court).</li>
          <li>The winning bidder picks trump, the other 4 cards are dealt, and anyone may then call Full court.</li>
          <li>Number bid: +5 / -10. Half court (win all 4 with the first 4 cards): +10 / -20. Full court (win all 8): +20 / -40.</li>
        </ul>
      </details>
    </main>
  )
}
