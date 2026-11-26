// Brings rooms saved by older versions up to the current Room shape, so a
// deploy never breaks a room that is already in Redis or SQLite.
//
// Schema 1 → 2:
// - "hand" became "round": history[].handNo → roundNo, game.handNo → roundNo,
//   the 'handOver' phase (and pausedPhase) → 'roundOver', and 'handOver' events → 'roundOver'
// - rooms gained playerCount (old rooms are all 6-player), turnTimer and lastGame
// - game state gained players; results and history records gained endedEarly
//
// Schema 2 → 3:
// - rooms gained settings (turn timer off, 30 s), scoreResets and notices
// - the turn timer gained totalMs and an 'untimed' kind; any stored timer is
//   dropped so the current decision gets a fresh one under the new settings

// Schema 3 → 4:
// - rooms and game states gained variant ('chagdi' for every older room)
// - game states gained the 28 fields (hidden trump, card points, target, K-Q);
//   results and history records gained cardPoints, target and kq (null)

import type { Room } from './room.ts'
import { ROOM_SCHEMA, defaultSettings } from './room.ts'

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

  // Schema 3
  r.settings ??= defaultSettings()
  r.scoreResets ??= []
  r.notices ??= []
  if ((raw.schema ?? 1) < 3) r.turnTimer = null

  // Schema 4
  r.variant ??= 'chagdi'
  r.history = (r.history as Loose[]).map((rec) => ({ cardPoints: null, target: null, kq: null, ...rec }))

  if (r.game) {
    const { handNo, ...g } = r.game as Loose
    g.roundNo ??= handNo
    g.players ??= r.playerCount
    g.phase = renamePhase(g.phase)
    g.pausedPhase = renamePhase(g.pausedPhase ?? null)
    if (g.result) {
      g.result.endedEarly ??= false
      g.result.cardPoints ??= null
      g.result.target ??= null
      g.result.kq ??= null
    }
    g.variant ??= r.variant
    g.hiddenTrump ??= null
    g.trumpRevealed ??= false
    g.mustTrump ??= null
    g.cardPoints ??= { A: 0, B: 0 }
    g.target ??= null
    g.kqDeclared ??= false
    g.kq ??= null
    g.events = ((g.events ?? []) as Loose[]).map((e) =>
      e.type === 'handOver' ? { ...e, type: 'roundOver', endedEarly: false } : e)
    r.game = g
  }

  r.schema = ROOM_SCHEMA
  return r as unknown as Room
}
