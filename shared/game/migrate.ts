// Brings rooms saved by older versions up to the current Room shape, so a
// deploy never breaks a room that is already in Redis or SQLite.
//
// Schema 1 → 2:
// - "hand" became "round": history[].handNo → roundNo, game.handNo → roundNo,
//   the 'handOver' phase (and pausedPhase) → 'roundOver', and 'handOver' events → 'roundOver'
// - rooms gained playerCount (old rooms are all 6-player), turnTimer and lastGame
// - game state gained players; results and history records gained endedEarly

import type { Room } from './room.ts'
import { ROOM_SCHEMA } from './room.ts'

type Loose = Record<string, unknown> & { [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any

const renamePhase = (p: unknown) => (p === 'handOver' ? 'roundOver' : p)

/** Returns the same object if it is already current; otherwise an upgraded copy. */
export function migrateRoom(stored: Room): Room {
  const raw = stored as unknown as Loose
  if (typeof raw.schema === 'number' && raw.schema >= ROOM_SCHEMA) return stored
  const r: Loose = structuredClone(raw)

  r.playerCount ??= 6
  r.turnTimer ??= null
  r.lastGame ??= null
  r.autoDueAt ??= null
  r.history = ((r.history ?? []) as Loose[]).map(({ handNo, ...rec }) => ({
    ...rec,
    roundNo: rec.roundNo ?? handNo,
    endedEarly: rec.endedEarly ?? false,
  }))

  if (r.game) {
    const { handNo, ...g } = r.game as Loose
    g.roundNo ??= handNo
    g.players ??= r.playerCount
    g.phase = renamePhase(g.phase)
    g.pausedPhase = renamePhase(g.pausedPhase ?? null)
    if (g.result) g.result.endedEarly ??= false
    g.events = ((g.events ?? []) as Loose[]).map((e) =>
      e.type === 'handOver' ? { ...e, type: 'roundOver', endedEarly: false } : e)
    r.game = g
  }

  r.schema = ROOM_SCHEMA
  return r as unknown as Room
}
