import type { Room } from '../shared/game/index.ts'

export interface LoadedRoom {
  room: Room
  /** Increases by one on every save; used for compare-and-set. */
  version: number
  /** Player token → last time (ms) that player polled. */
  presence: Record<string, number>
}

/**
 * Where rooms live. Serverless functions share nothing in memory, so every
 * change is a compare-and-set on `version`: a save fails if anyone else saved
 * first, and the caller reloads and tries again.
 */
export interface RoomStore {
  /** Loads a room. With `seen`, first records that token as present (one round trip). */
  load(code: string, seen?: { token: string; now: number }): Promise<LoadedRoom | null>
  /** Marks a player as present without loading the room. */
  touch(code: string, token: string, now: number): Promise<void>
  /**
   * Saves only if the stored version still equals `version` (0 = the room must not exist yet).
   * The room is deleted after `keepUntil`. Returns false if someone else saved first.
   */
  save(room: Room, version: number, keepUntil: number): Promise<boolean>
}
