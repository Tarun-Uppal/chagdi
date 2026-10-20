import { Redis as UpstashRedis } from '@upstash/redis'
import IORedis from 'ioredis'
import type { Room } from '../shared/game/index.ts'
import type { LoadedRoom, RoomStore } from './store.ts'

// Each room is a hash { v, data } at room:<code>, expiring at its keep-until
// time. Presence is a hash of token → last-poll time at presence:<code>. Lua
// scripts keep every call to a single Redis command and make the
// compare-and-set atomic.

const LOAD = `
local r = redis.call('HMGET', KEYS[1], 'v', 'data')
if not r[1] then return nil end
if ARGV[1] ~= '' then
  redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
  redis.call('PEXPIRE', KEYS[2], ARGV[3])
end
return { r[1], r[2], redis.call('HGETALL', KEYS[2]) }
`

const TOUCH = `
redis.call('HSET', KEYS[2], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[2], ARGV[3])
return 1
`

const SAVE = `
local v = redis.call('HGET', KEYS[1], 'v')
if (v or '0') ~= ARGV[1] then return 0 end
redis.call('HSET', KEYS[1], 'v', tostring(tonumber(ARGV[1]) + 1), 'data', ARGV[2])
redis.call('PEXPIREAT', KEYS[1], ARGV[3])
return 1
`

const keys = (code: string) => [`room:${code}`, `presence:${code}`]
/** Presence outlives its last poll by an hour; a room nobody polls has nobody connected anyway. */
const PRESENCE_TTL_MS = String(60 * 60 * 1000)

/** Runs a Lua script; the same scripts work over either client. */
export type Eval = (script: string, keys: string[], args: string[]) => Promise<unknown>

/** A normal Redis server over TCP: a `redis://` or TLS `rediss://` URL. */
export function tcpEval(url: string): Eval {
  // One connection per warm serverless instance, reused across requests.
  const client = new IORedis(url, { maxRetriesPerRequest: 2, connectTimeout: 5000 })
  client.on('error', (e) => console.error('redis:', e.message))
  return (script, keys, args) => client.eval(script, keys.length, ...keys, ...args)
}

/** Upstash's HTTP API (REST URL + token). */
export function upstashEval(url: string, token: string): Eval {
  const client = new UpstashRedis({ url, token, automaticDeserialization: false })
  return (script, keys, args) => client.eval(script, keys, args)
}

export class RedisStore implements RoomStore {
  private redis: { eval: Eval }

  constructor(evaluate: Eval) {
    this.redis = { eval: evaluate }
  }

  /**
   * Picks a connection from the environment:
   * - `REDIS_URL` (redis:// or rediss://), e.g. Redis Cloud, Upstash's TCP endpoint or your own server
   * - `UPSTASH_REDIS_REST_URL` + `_TOKEN`, or `KV_REST_API_URL` + `_TOKEN` (Upstash's HTTP API)
   */
  static fromEnv(env: NodeJS.ProcessEnv = process.env): RedisStore | null {
    if (env.REDIS_URL) return new RedisStore(tcpEval(env.REDIS_URL))
    const url = env.UPSTASH_REDIS_REST_URL ?? env.KV_REST_API_URL
    const token = env.UPSTASH_REDIS_REST_TOKEN ?? env.KV_REST_API_TOKEN
    if (!url || !token) return null
    return new RedisStore(upstashEval(url, token))
  }

  async load(code: string, seen?: { token: string; now: number }): Promise<LoadedRoom | null> {
    const res = (await this.redis.eval(LOAD, keys(code), [seen?.token ?? '', String(seen?.now ?? 0), PRESENCE_TTL_MS])) as
      [string, string, string[]] | null
    if (!res) return null // room missing
    const [version, data, flat] = res
    const presence: Record<string, number> = {}
    for (let i = 0; i < flat.length; i += 2) presence[flat[i]] = Number(flat[i + 1])
    return { room: JSON.parse(data) as Room, version: Number(version), presence }
  }

  async touch(code: string, token: string, now: number): Promise<void> {
    await this.redis.eval(TOUCH, keys(code), [token, String(now), PRESENCE_TTL_MS])
  }

  async save(room: Room, version: number, keepUntil: number): Promise<boolean> {
    const res = await this.redis.eval(SAVE, keys(room.code), [String(version), JSON.stringify(room), String(Math.round(keepUntil))])
    return Number(res) === 1
  }
}
