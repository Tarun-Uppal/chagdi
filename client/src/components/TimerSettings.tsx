import { RULES, type RoomView } from '../../../shared/game/index.ts'
import type { ClientAction } from '../../../shared/protocol.ts'
import { timerLabel } from '../names.ts'

/** The turn timer toggle and length: editable by the host, read-only for everyone else. */
export function TimerSettings({ view, act, note }: {
  view: RoomView
  act: (a: ClientAction) => Promise<unknown>
  note?: string
}) {
  const s = view.settings
  if (view.hostId !== view.you) {
    return <div className="timer-settings readonly">Turn timer: <strong>{timerLabel(s)}</strong></div>
  }
  return (
    <div className="timer-settings">
      <label className="switch">
        <input
          type="checkbox"
          role="switch"
          checked={s.turnTimerEnabled}
          onChange={(e) => act({ type: 'updateSettings', settings: { turnTimerEnabled: e.target.checked } })}
        />
        <span>Turn timer</span>
      </label>
      <select
        aria-label="Seconds per turn"
        value={s.turnTimeoutSeconds}
        onChange={(e) => act({ type: 'updateSettings', settings: { turnTimeoutSeconds: Number(e.target.value) } })}
      >
        {RULES.turnTimeoutOptions.map((n) => <option key={n} value={n}>{n} seconds</option>)}
      </select>
      {note && <p className="muted small">{note}</p>}
    </div>
  )
}
