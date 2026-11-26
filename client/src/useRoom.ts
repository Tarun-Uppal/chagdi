import { useCallback, useEffect, useRef, useState } from 'react'
import { RULES, type RoomView } from '../../shared/game/index.ts'
import type { ApiResult, ClientAction, Outcome, RoomClosed, Session } from '../../shared/protocol.ts'
import { api, storage } from './api.ts'

export interface RoomState {
  view: RoomView | null
  closed: RoomClosed | null
  /** Final scores of a game the host just ended; everyone is back in the lobby underneath. */
  gameOver: RoomClosed | null
  dismissGameOver: () => void
  notice: string | null
  /** False after a poll fails; true again once one succeeds. */
  connected: boolean
  /** True while we try to rejoin a saved session on load. */
  restoring: boolean
  /** Milliseconds to add to Date.now() to get server time. */
  clockOffset: number
  enter: (session: Session, outcome: Outcome) => void
  act: (action: ClientAction) => Promise<ApiResult<object>>
  dismissClosed: () => void
  error: string | null
}

export function useRoom(): RoomState {
  const [session, setSession] = useState<Session | null>(storage.session)
  const [view, setView] = useState<RoomView | null>(null)
  const [closed, setClosed] = useState<RoomClosed | null>(null)
  const [gameOver, setGameOver] = useState<RoomClosed | null>(null)
  const prevView = useRef<RoomView | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [connected, setConnected] = useState(true)
  const [restoring, setRestoring] = useState(() => storage.session() !== null)
  const [clockOffset, setClockOffset] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const errorTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const lastRev = useRef(0)
  const kick = useRef<() => void>(() => {})

  const leave = useCallback((next: { notice?: string; closed?: RoomClosed }) => {
    storage.setSession(null)
    setSession(null)
    setView(null)
    prevView.current = null
    setGameOver(null)
    lastRev.current = 0
    setNotice(next.notice ?? null)
    if (next.closed) setClosed(next.closed)
  }, [])

  /** Applies a server outcome, ignoring responses older than what we already show. */
  const apply = useCallback((outcome: Outcome) => {
    if (outcome.status === 'left') return leave({})
    if (outcome.status === 'closed') return leave({ closed: outcome.info })
    if (outcome.rev < lastRev.current) return
    lastRev.current = outcome.rev
    const prev = prevView.current
    const next = outcome.view
    prevView.current = next
    // The host ended the game: show its final scores, using the history we last saw.
    if (prev?.status === 'playing' && next.status === 'lobby' && next.lastGame) {
      setGameOver({
        code: next.code,
        reason: 'ended',
        teamNames: next.lastGame.teamNames,
        scores: next.lastGame.scores,
        history: prev.history,
        scoreResets: prev.scoreResets,
        players: prev.players.map((p) => ({ username: p.username, team: p.team, seat: p.seat })),
      })
    }
    setView(next)
    setClockOffset(outcome.view.serverNow - Date.now())
  }, [leave])

  // Poll while in a room: every second, or every few seconds in a background tab.
  useEffect(() => {
    if (!session) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      clearTimeout(timer)
      const res = await api.poll(session)
      if (stopped) return
      setRestoring(false)
      if (res.ok) {
        setConnected(true)
        apply(res.outcome)
      } else if (res.code === 'NETWORK' || res.code === 'BUSY') {
        setConnected(false)
      } else {
        leave({ notice: res.code === 'GONE' ? 'You are no longer in that room. The host may have removed you.' : res.error })
        return
      }
      timer = setTimeout(tick, document.hidden ? RULES.hiddenTabPollIntervalMs : RULES.pollIntervalMs)
    }
    kick.current = () => void tick()
    const onVisible = () => { if (!document.hidden) void tick() }
    document.addEventListener('visibilitychange', onVisible)
    void tick()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [session, apply, leave])

  const enter = useCallback((s: Session, outcome: Outcome) => {
    storage.setSession(s)
    lastRev.current = 0
    setClosed(null)
    setNotice(null)
    setSession(s)
    apply(outcome)
    const url = new URL(window.location.href)
    url.searchParams.delete('room')
    window.history.replaceState(null, '', url)
  }, [apply])

  const act = useCallback(async (action: ClientAction): Promise<ApiResult<object>> => {
    if (!session) return { ok: false, error: 'Not in a room' }
    const res = await api.act(session, action)
    if (res.ok) {
      apply(res.outcome)
    } else {
      setError(res.error)
      clearTimeout(errorTimer.current)
      errorTimer.current = setTimeout(() => setError(null), 4000)
      kick.current() // our view may be stale; refresh now
    }
    return res
  }, [session, apply])

  return {
    view, closed, gameOver, notice, connected, restoring, clockOffset, error, enter, act,
    dismissClosed: useCallback(() => setClosed(null), []),
    dismissGameOver: useCallback(() => setGameOver(null), []),
  }
}

/** Re-renders every `ms` and returns the current server-adjusted time. */
export function useNow(clockOffset: number, ms = 1000): number {
  const [now, setNow] = useState(() => Date.now() + clockOffset)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() + clockOffset), ms)
    return () => clearInterval(id)
  }, [clockOffset, ms])
  return now
}
