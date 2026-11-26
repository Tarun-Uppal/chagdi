import { useEffect, useRef, useState } from 'react'
import type { RoomView } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { TimerSettings } from './TimerSettings.tsx'

/** The host's in-game settings: turn timer and score reset, behind a gear icon. */
export function HostMenu({ view, act }: { view: RoomView; act: (a: ClientAction) => Promise<unknown> }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  if (view.hostId !== view.you) return null

  function reset() {
    if (window.confirm("Reset both team scores to 0? This can't be undone.")) {
      void act({ type: 'resetScore' })
      setOpen(false)
    }
  }

  return (
    <div className="host-menu" ref={ref}>
      <button type="button" className="btn ghost gear" aria-label="Host settings" aria-expanded={open} onClick={() => setOpen(!open)}>
        ⚙
      </button>
      {open && (
        <div className="host-menu-panel" role="dialog" aria-label="Host settings">
          <h4>Host settings</h4>
          <TimerSettings view={view} act={act} note="Changes apply from the next turn." />
          <button type="button" className="btn danger ghost full" onClick={reset}>Reset score</button>
        </div>
      )}
    </div>
  )
}
