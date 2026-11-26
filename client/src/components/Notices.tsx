import { useEffect, useRef, useState } from 'react'
import type { RoomNotice } from '../../../shared/game/index.ts'
import { noticeText } from '../names.ts'

/** Announces each new host action (timer changes, score resets) once, to everyone in the room. */
export function Notices({ code, notices }: { code: string; notices: RoomNotice[] }) {
  const [shown, setShown] = useState<RoomNotice | null>(null)
  const seen = useRef<{ code: string; id: number } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const latest = notices.at(-1) ?? null
  const lastId = latest?.id ?? 0

  // Keyed on the newest id: polls deliver a fresh array every second, which must not restart anything.
  useEffect(() => {
    const prev = seen.current
    seen.current = { code, id: lastId }
    // On first sight of a room (join, refresh) don't replay old notices.
    if (!prev || prev.code !== code || lastId <= prev.id || !latest) return
    setShown(latest)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setShown(null), 4000)
  }, [code, lastId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => clearTimeout(timer.current), [])

  if (!shown) return null
  return <div key={shown.id} className="room-notice" role="status">{noticeText(shown)}</div>
}
