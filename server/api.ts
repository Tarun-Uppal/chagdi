import { GameError } from '../shared/game/index.ts'
import type { ApiName } from '../shared/protocol.ts'
import { RedisStore } from './redisStore.ts'
import { type ChagdiService, createService } from './service.ts'
import type { RoomStore } from './store.ts'

export const API_NAMES: readonly ApiName[] = ['create', 'join', 'poll', 'action']

const STATUS: Record<string, number> = { NOT_FOUND: 404, GONE: 410, BUSY: 409, CONFIG: 500 }

/** Runs one API call and maps game errors to HTTP status codes. */
export async function handleApi(service: ChagdiService, name: ApiName, body: unknown): Promise<{ status: number; body: object }> {
  try {
    const result = await service[name](body as never)
    return { status: 200, body: { ok: true, ...result } }
  } catch (e) {
    if (e instanceof GameError) return { status: STATUS[e.code] ?? 400, body: { ok: false, error: e.message, code: e.code } }
    console.error(`api/${name} failed`, e)
    if (isStoreUnreachable(e)) {
      return { status: 503, body: { ok: false, error: "The server can't reach its database. Please try again shortly.", code: 'STORE' } }
    }
    return { status: 500, body: { ok: false, error: 'Something went wrong on the server' } }
  }
}

const NETWORK_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT'])

/** True when the room store (Redis) could not be reached, as opposed to a bug. */
function isStoreUnreachable(e: unknown): boolean {
  if (!(e instanceof Error)) return false
  if (e.name === 'MaxRetriesPerRequestError') return true // ioredis gave up connecting
  const code = (e as { code?: unknown }).code
  return typeof code === 'string' && NETWORK_CODES.has(code)
}

/**
 * Upstash Redis when its credentials are set (always, on Vercel); otherwise a
 * local SQLite file. SQLite is imported lazily so serverless bundles never load it.
 */
export async function storeFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<RoomStore> {
  const redis = RedisStore.fromEnv(env)
  if (redis) return redis
  if (env.VERCEL) {
    throw new GameError(
      'No database configured. Set REDIS_URL (or Upstash REST credentials) in the Vercel project and redeploy.',
      'CONFIG',
    )
  }
  const { SqliteStore } = await import('./sqliteStore.ts')
  return new SqliteStore(env.DB_PATH ?? 'data/chagdi.db')
}

let shared: Promise<ChagdiService> | null = null

/** One service per warm serverless instance. */
export function serviceFromEnv(): Promise<ChagdiService> {
  shared ??= storeFromEnv().then((store) => createService({ store }))
  shared.catch(() => { shared = null })
  return shared
}

/** A Web-standard POST handler, as Vercel functions export. */
export function vercelHandler(name: ApiName) {
  return async (req: Request): Promise<Response> => {
    const body = await req.json().catch(() => null)
    let result: { status: number; body: object }
    try {
      result = await handleApi(await serviceFromEnv(), name, body)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Server misconfigured'
      result = { status: 500, body: { ok: false, error: message, code: 'CONFIG' } }
    }
    return Response.json(result.body, { status: result.status, headers: { 'cache-control': 'no-store' } })
  }
}
