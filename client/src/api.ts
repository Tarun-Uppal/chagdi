import type { PlayerCount, Variant } from '../../shared/game/index.ts'
import type { ApiName, ApiRequests, ApiResponses, ApiResult, ClientAction, Session } from '../../shared/protocol.ts'

const TIMEOUT_MS = 10_000

/** POST /api/<name>. In dev, Vite proxies /api to the local server. */
async function call<N extends ApiName>(name: N, body: ApiRequests[N]): Promise<ApiResult<ApiResponses[N]>> {
  try {
    const res = await fetch(`/api/${name}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const json = (await res.json().catch(() => null)) as ApiResult<ApiResponses[N]> | null
    return json ?? { ok: false, error: `Server error (${res.status})`, code: 'NETWORK' }
  } catch {
    return { ok: false, error: 'Could not reach the server. Check your connection.', code: 'NETWORK' }
  }
}

export const api = {
  create: (username: string, playerCount: PlayerCount, variant: Variant) => call('create', { username, playerCount, variant }),
  join: (code: string, username: string) => call('join', { code, username }),
  poll: (s: Session) => call('poll', { code: s.code, token: s.token }),
  act: (s: Session, action: ClientAction) => call('action', { code: s.code, token: s.token, action }),
}

// ---------------------------------------------------------------- localStorage

const USERNAME_KEY = 'chagdi:username'
const SESSION_KEY = 'chagdi:session'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Storage unavailable (private mode): the game still works for this tab.
  }
}

export const storage = {
  username: () => read(USERNAME_KEY) ?? '',
  setUsername: (name: string) => write(USERNAME_KEY, name),
  session: (): Session | null => {
    try {
      const raw = read(SESSION_KEY)
      return raw ? (JSON.parse(raw) as Session) : null
    } catch {
      return null
    }
  },
  setSession: (s: Session | null) => write(SESSION_KEY, s ? JSON.stringify(s) : null),
}
