import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { RULES, type RoomView } from '../shared/game/index.ts'
import type { ApiName, ClientAction, Outcome, Session } from '../shared/protocol.ts'
import { handleApi } from './api.ts'
import { RedisStore, tcpEval, upstashEval } from './redisStore.ts'
import { type ChagdiService, createService } from './service.ts'
import { SqliteStore } from './sqliteStore.ts'
import type { RoomStore } from './store.ts'

// Runs against SQLite always; against Redis over TCP when TEST_REDIS_URL is set;
// and against Upstash's REST API when TEST_UPSTASH_URL / TEST_UPSTASH_TOKEN are set.
const dir = mkdtempSync(join(tmpdir(), 'chagdi-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const backends: [string, () => RoomStore][] = [['sqlite', () => new SqliteStore(join(dir, `${Math.random()}.db`))]]
if (process.env.TEST_REDIS_URL) {
  const evaluate = tcpEval(process.env.TEST_REDIS_URL)
  backends.push(['redis (REDIS_URL)', () => new RedisStore(evaluate)])
}
if (process.env.TEST_UPSTASH_URL && process.env.TEST_UPSTASH_TOKEN) {
  const evaluate = upstashEval(process.env.TEST_UPSTASH_URL, process.env.TEST_UPSTASH_TOKEN)
  backends.push(['redis (Upstash REST)', () => new RedisStore(evaluate)])
}

type Res = { ok: boolean; error?: string; code?: string; session?: Session; outcome?: Outcome; status?: number }
const NAMES = ['Tarun', 'Priya', 'Arjun', 'Meera', 'Kabir', 'Sana']

describe.each(backends)('service on %s', (_name, makeStore) => {
  let store: RoomStore
  let service: ChagdiService
  let t: number
  let sessions: Session[]

  const call = async (name: ApiName, body: unknown): Promise<Res> => {
    const r = await handleApi(service, name, body)
    return { ...(r.body as Res), status: r.status }
  }
  const poll = (i: number) => call('poll', { code: sessions[i].code, token: sessions[i].token })
  const act = (i: number, action: ClientAction) => call('action', { code: sessions[i].code, token: sessions[i].token, action })
  const viewOf = async (i: number): Promise<RoomView> => {
    const r = await poll(i)
    if (r.outcome?.status !== 'open') throw new Error(`expected open room, got ${JSON.stringify(r)}`)
    return r.outcome.view
  }
  const pollAll = () => Promise.all(sessions.map((_, i) => poll(i)))
  const bySeat = async (seat: number) => {
    for (let i = 0; i < sessions.length; i++) if ((await viewOf(i)).game?.mySeat === seat) return i
    throw new Error(`nobody in seat ${seat}`)
  }

  async function fullRoom() {
    const created = await call('create', { username: NAMES[0] })
    sessions = [created.session!]
    for (let i = 1; i < 6; i++) sessions.push((await call('join', { code: sessions[0].code, username: NAMES[i] })).session!)
  }

  async function startedGame() {
    await fullRoom()
    for (let i = 0; i < 6; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    t += RULES.timing.dealing1Ms
    await pollAll()
  }

  beforeEach(() => {
    store = makeStore()
    t = Date.now()
    service = createService({ store, now: () => t })
  })

  it('creates a room, rejects duplicate names and a 7th player', async () => {
    await fullRoom()
    const code = sessions[0].code
    expect(await call('join', { code, username: 'Dev' })).toMatchObject({ ok: false, error: 'Room is full', status: 400 })
    expect(await call('join', { code: 'ZZZZZ', username: 'Dev' })).toMatchObject({ ok: false, code: 'NOT_FOUND', status: 404 })

    const created = await call('create', { username: 'Tarun' })
    expect(await call('join', { code: created.session!.code.toLowerCase(), username: 'TARUN' }))
      .toMatchObject({ ok: false, code: 'NAME_TAKEN' })
    expect(await call('create', { username: 'x' })).toMatchObject({ ok: false, code: 'BAD_NAME' })

    const view = await viewOf(3)
    expect(view.players.map((p) => p.username)).toEqual(NAMES)
    expect(view.players.every((p) => p.connected)).toBe(true)
  })

  it('starts only with 3 / 3 teams and runs the first deal once it is due', async () => {
    await fullRoom()
    expect(await act(0, { type: 'start' })).toMatchObject({ ok: false, error: 'Team A needs 3 more players' })
    for (let i = 0; i < 6; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect(await act(1, { type: 'start' })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    expect((await act(0, { type: 'start' })).ok).toBe(true)

    expect((await viewOf(2)).game!.phase).toBe('dealing1')
    t += RULES.timing.dealing1Ms - 1
    expect((await viewOf(2)).game!.phase).toBe('dealing1')
    t += 1
    const v = await viewOf(2)
    expect(v.game!.phase).toBe('bidding')
    expect(v.game!.myHand).toHaveLength(4)
    for (const p of v.players) expect(p.seat! % 2 === 0 ? 'A' : 'B').toBe(p.team)
  })

  it('never sends another player\'s cards', async () => {
    await startedGame()
    const views = await Promise.all(sessions.map((_, i) => viewOf(i)))
    const all = views.flatMap((v) => v.game!.myHand)
    expect(new Set(all).size).toBe(24)
    for (const v of views) {
      const json = JSON.stringify(v)
      for (const card of all) if (!v.game!.myHand.includes(card)) expect(json).not.toContain(`"${card}"`)
      expect(json).not.toContain(sessions[0].token)
    }
  })

  it('accepts only the first of several simultaneous full court calls', async () => {
    await startedGame()
    const dealer = (await viewOf(0)).game!.dealer
    const first = await bySeat((dealer + 1) % 6)
    expect((await act(first, { type: 'bid', amount: 6 })).ok).toBe(true)
    for (let k = 2; k <= 6; k++) expect((await act(await bySeat((dealer + k) % 6), { type: 'pass' })).ok).toBe(true)
    expect((await act(first, { type: 'chooseTrump', trump: 'S' })).ok).toBe(true)
    t += RULES.timing.dealing2Ms
    expect((await viewOf(0)).game!.phase).toBe('fullCourtCall')

    const callers = [1, 2, 3, 4]
    const results = await Promise.all(callers.map((i) => act(i, { type: 'fullCourt' })))
    expect(results.filter((r) => r.ok)).toHaveLength(1)
    for (const r of results.filter((r) => !r.ok)) expect(r.error).toMatch(/already been called/)
    const winner = callers[results.findIndex((r) => r.ok)]
    const v = await viewOf(0)
    expect(v.game!.phase).toBe('fullCourtTrump')
    expect(v.game!.contract).toMatchObject({ type: 'fullCourt', declarer: (await viewOf(winner)).game!.mySeat, bid: 6 })
  })

  it('pauses when a player stops polling and resumes when they come back', async () => {
    await startedGame()
    const phase = (await viewOf(0)).game!.phase
    t += RULES.presenceTimeoutMs - 1000
    await Promise.all([0, 1, 2, 4, 5].map(poll))
    expect((await viewOf(0)).game!.phase).toBe(phase)
    t += 1000
    const paused = await viewOf(0)
    expect(paused.game!.phase).toBe('paused')
    expect(paused.players.find((p) => p.username === NAMES[3])!.connected).toBe(false)
    expect(await act(paused.game!.currentTurn === 0 ? 0 : 1, { type: 'pass' })).toMatchObject({ ok: false })

    const back = await viewOf(3) // the "refresh": polling with the saved token
    expect(back.game!.phase).toBe(phase)
    expect(back.players.every((p) => p.connected)).toBe(true)
    expect(back.you).toBe(sessions[3].playerId)
  })

  it('keeps rooms in the store across "restarts" (a fresh service)', async () => {
    await startedGame()
    const before = await viewOf(4)
    service = createService({ store, now: () => t })
    const after = await viewOf(4)
    expect(after.game!.myHand).toEqual(before.game!.myHand)
    expect(after.game!.dealer).toBe(before.game!.dealer)
  })

  it('lets players leave the lobby, and tells a removed player they are gone', async () => {
    await fullRoom()
    expect((await act(5, { type: 'leave' })).outcome).toEqual({ status: 'left' })
    expect(await poll(5)).toMatchObject({ ok: false, code: 'GONE', status: 410 })
    expect((await act(0, { type: 'remove', playerId: sessions[4].playerId })).ok).toBe(true)
    expect(await poll(4)).toMatchObject({ ok: false, code: 'GONE' })
    expect((await viewOf(0)).players).toHaveLength(4)
  })

  it('ends the room for everyone when the host says so', async () => {
    await startedGame()
    expect(await act(1, { type: 'endRoom' })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    const res = await act(0, { type: 'endRoom' })
    expect(res.outcome).toMatchObject({ status: 'closed', info: { reason: 'ended', scores: { A: 0, B: 0 } } })
    expect((await poll(3)).outcome).toMatchObject({ status: 'closed', info: { reason: 'ended' } })
    expect(await act(3, { type: 'ready' })).toMatchObject({ ok: true, outcome: { status: 'closed' } })
  })

  it('closes the room with final scores once it expires', async () => {
    await startedGame()
    t += RULES.roomTtlMs
    const res = await poll(2)
    expect(res.outcome).toMatchObject({ status: 'closed', info: { reason: 'expired' } })
    if (res.outcome?.status === 'closed') expect(res.outcome.info.players.map((p) => p.username).sort()).toEqual([...NAMES].sort())
  })
})
