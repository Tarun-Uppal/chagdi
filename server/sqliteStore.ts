import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Room } from '../shared/game/index.ts'
import type { LoadedRoom, RoomStore } from './store.ts'

/**
 * SQLite store for local development and self-hosting (Docker, a VPS).
 * Presence is kept in memory, which is fine for a single server process.
 */
export class SqliteStore implements RoomStore {
  private db: DatabaseSync
  private select: StatementSync
  private insert: StatementSync
  private update: StatementSync
  private removeExpired: StatementSync
  private presence = new Map<string, Record<string, number>>()

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
    this.db = new DatabaseSync(path)
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS rooms (
        code TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        data TEXT NOT NULL,
        keep_until INTEGER NOT NULL
      );
    `)
    this.select = this.db.prepare('SELECT version, data FROM rooms WHERE code = ? AND keep_until > ?')
    this.insert = this.db.prepare('INSERT INTO rooms (code, version, data, keep_until) VALUES (?, 1, ?, ?)')
    this.update = this.db.prepare('UPDATE rooms SET version = version + 1, data = ?, keep_until = ? WHERE code = ? AND version = ?')
    this.removeExpired = this.db.prepare('DELETE FROM rooms WHERE keep_until <= ?')
  }

  async load(code: string, seen?: { token: string; now: number }): Promise<LoadedRoom | null> {
    const row = this.select.get(code, Date.now()) as { version: number; data: string } | undefined
    if (!row) return null
    if (seen) await this.touch(code, seen.token, seen.now)
    return { room: JSON.parse(row.data) as Room, version: row.version, presence: { ...this.presence.get(code) } }
  }

  async touch(code: string, token: string, now: number): Promise<void> {
    const map = this.presence.get(code) ?? {}
    map[token] = now
    this.presence.set(code, map)
  }

  async save(room: Room, version: number, keepUntil: number): Promise<boolean> {
    const data = JSON.stringify(room)
    if (version === 0) {
      this.purge(Date.now())
      try {
        this.insert.run(room.code, data, keepUntil)
        return true
      } catch {
        return false // code already taken
      }
    }
    return Number(this.update.run(data, keepUntil, room.code, version).changes) === 1
  }

  /** Deletes rooms past their keep-until time. */
  purge(now: number) {
    this.removeExpired.run(now)
    for (const code of this.presence.keys()) {
      if (!this.select.get(code, now)) this.presence.delete(code)
    }
  }

  close() {
    this.db.close()
  }
}
