import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { RULES, type RoomView, suitOf } from '../shared/game/index.ts'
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

  it('End game returns everyone to the lobby of the same room, teams kept and scores reset', async () => {
    await startedGame()
    const code = sessions[0].code
    expect(await act(1, { type: 'endGame' })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    const res = await act(0, { type: 'endGame' })
    expect(res.outcome).toMatchObject({ status: 'open', view: { status: 'lobby', code, lastGame: { scores: { A: 0, B: 0 } } } })
    // Nobody is disconnected or removed: every player's token still works.
    for (let i = 0; i < 6; i++) {
      const v = await viewOf(i)
      expect(v).toMatchObject({ status: 'lobby', code, scores: { A: 0, B: 0 }, history: [], game: null })
      expect(v.players.map((p) => p.username)).toEqual(NAMES)
      expect(v.players.find((p) => p.id === sessions[i].playerId)!.team).toBe(i % 2 === 0 ? 'A' : 'B')
      expect(v.lastGame).toMatchObject({ teamNames: { A: 'Team A', B: 'Team B' }, scores: { A: 0, B: 0 } })
    }
    // Teams can still change, and the host can start the next game in the same room.
    expect((await act(1, { type: 'joinTeam', team: null })).ok).toBe(true)
    expect(await act(0, { type: 'start' })).toMatchObject({ ok: false, error: 'Team B needs 1 more player' })
    expect((await act(1, { type: 'joinTeam', team: 'B' })).ok).toBe(true)
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    expect((await viewOf(4)).game!.roundNo).toBe(1)
  })

  it('only the host can change the turn timer or reset the score, and everyone sees it', async () => {
    await fullRoom()
    expect((await viewOf(3)).settings).toEqual({ turnTimerEnabled: false, turnTimeoutSeconds: 30 })
    expect(await act(2, { type: 'updateSettings', settings: { turnTimerEnabled: true } })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    expect(await act(0, { type: 'updateSettings', settings: { turnTimeoutSeconds: 20 } })).toMatchObject({ ok: false })
    expect((await act(0, { type: 'updateSettings', settings: { turnTimerEnabled: true, turnTimeoutSeconds: 60 } })).ok).toBe(true)
    const lobbyView = await viewOf(3)
    expect(lobbyView.settings).toEqual({ turnTimerEnabled: true, turnTimeoutSeconds: 60 })
    expect(lobbyView.notices.at(-1)).toMatchObject({ type: 'timer', byName: NAMES[0], enabled: true, seconds: 60 })

    for (let i = 0; i < 6; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect(await act(0, { type: 'resetScore' })).toMatchObject({ ok: false }) // no game yet
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    expect(await act(4, { type: 'resetScore' })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    expect((await act(0, { type: 'resetScore' })).ok).toBe(true)
    const v = await viewOf(5)
    expect(v.scores).toEqual({ A: 0, B: 0 })
    expect(v.scoreResets).toEqual([expect.objectContaining({ afterRounds: 0, byName: NAMES[0] })])
    expect(v.notices.at(-1)).toMatchObject({ type: 'scoreReset', byName: NAMES[0] })
    // Mid-game timer changes are host-only too.
    expect(await act(1, { type: 'updateSettings', settings: { turnTimerEnabled: false } })).toMatchObject({ ok: false, code: 'NOT_HOST' })
    expect((await act(0, { type: 'updateSettings', settings: { turnTimerEnabled: false } })).ok).toBe(true)
  })

  it('plays 28: a 4-player room whose hidden trump never reaches the other players', async () => {
    const created = await call('create', { username: NAMES[0], variant: 'twentyEight', playerCount: 6 })
    expect(created.outcome).toMatchObject({ view: { variant: 'twentyEight', playerCount: 4, rules: { minBid: 16, maxBid: 28 } } })
    sessions = [created.session!]
    for (let i = 1; i < 4; i++) sessions.push((await call('join', { code: sessions[0].code, username: NAMES[i] })).session!)
    for (let i = 0; i < 4; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    t += RULES.timing.dealing1Ms
    const v = await viewOf(0)
    expect(v.game!.myHand).toHaveLength(4)
    const bidder = await bySeat(v.game!.currentTurn!)
    expect((await act(bidder, { type: 'bid', amount: 17 })).ok).toBe(true)
    for (let k = 1; k <= 3; k++) expect((await act(await bySeat((v.game!.currentTurn! + k) % 4), { type: 'pass' })).ok).toBe(true)
    const mine = (await viewOf(bidder)).game!
    const card = mine.myHand[0]
    expect(await act((bidder + 1) % 4, { type: 'chooseTrump', trump: suitOf(card), card })).toMatchObject({ ok: false })
    expect((await act(bidder, { type: 'chooseTrump', trump: suitOf(card), card })).ok).toBe(true)
    t += RULES.timing.dealing2Ms
    for (let i = 0; i < 4; i++) {
      const view = await viewOf(i)
      expect(view.game!.trump).toBeNull()
      expect(view.game!.twentyEight!.trumpHidden).toBe(true)
      if (i === bidder) expect(view.game!.twentyEight!.myHiddenTrump).toMatchObject({ card })
      else expect(JSON.stringify(view)).not.toContain(`"${card}"`)
    }
  })

  it('creates 4-player rooms that start with 2 per team', async () => {
    const created = await call('create', { username: NAMES[0], playerCount: 4 })
    expect(created.outcome).toMatchObject({ status: 'open', view: { playerCount: 4, rules: { minBid: 7, cardsPerDeal: 6 } } })
    sessions = [created.session!]
    for (let i = 1; i < 4; i++) sessions.push((await call('join', { code: sessions[0].code, username: NAMES[i] })).session!)
    expect(await call('join', { code: sessions[0].code, username: NAMES[4] })).toMatchObject({ ok: false, code: 'ROOM_FULL' })
    expect(await act(0, { type: 'start' })).toMatchObject({ ok: false, error: 'Team A needs 2 more players' })
    for (let i = 0; i < 4; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    t += RULES.timing.dealing1Ms
    const v = await viewOf(1)
    expect(v.game!.myHand).toHaveLength(6)
    expect(v.game!.handCounts).toEqual([6, 6, 6, 6])
    expect(await call('create', { username: 'Dev', playerCount: 5 })).toMatchObject({ ok: false, code: 'BAD_MODE' })
  })

  it('makes a random move when a turn times out, and freezes the clock while paused', async () => {
    await fullRoom()
    expect((await act(0, { type: 'updateSettings', settings: { turnTimerEnabled: true } })).ok).toBe(true)
    for (let i = 0; i < 6; i++) await act(i, { type: 'joinTeam', team: i % 2 === 0 ? 'A' : 'B' })
    expect((await act(0, { type: 'start' })).ok).toBe(true)
    t += RULES.timing.dealing1Ms
    await pollAll()
    const v0 = await viewOf(0)
    const first = v0.game!.currentTurn!
    expect(v0.game!.timer).toMatchObject({ kind: 'turn', seats: [first], dueAt: t + RULES.turnTimeoutSeconds * 1000 })

    // Everyone keeps polling (so nobody looks disconnected) while the clock runs out.
    for (let waited = 0; waited < RULES.turnTimeoutSeconds * 1000; waited += 10_000) {
      expect((await viewOf(0)).game!.bids).toEqual([])
      await pollAll()
      t += 10_000
    }
    const v1 = await viewOf(0)
    expect(v1.game!.bids).toEqual([{ seat: first, call: 'pass' }])
    expect(v1.game!.events.at(-2)).toMatchObject({ type: 'timeout', seats: [first], move: 'pass' })

    // Seat 3's player stops polling: the game pauses, and so does the clock.
    const second = v1.game!.currentTurn!
    const quiet = await bySeat(3)
    const others = sessions.map((_, i) => i).filter((i) => i !== quiet)
    t += RULES.presenceTimeoutMs
    await Promise.all(others.map(poll))
    const paused = await viewOf(others[0])
    expect(paused.game!.phase).toBe('paused')
    expect(paused.game!.timer).toMatchObject({ dueAt: null, remainingMs: RULES.turnTimeoutSeconds * 1000 - RULES.presenceTimeoutMs })
    t += 5 * 60_000
    await Promise.all(others.map(poll))
    expect((await viewOf(others[0])).game!.bids).toHaveLength(1)

    await poll(quiet) // back
    const resumed = await viewOf(0)
    expect(resumed.game!.phase).toBe('bidding')
    expect(resumed.game!.currentTurn).toBe(second)
    expect(resumed.game!.timer!.dueAt).toBe(t + RULES.turnTimeoutSeconds * 1000 - RULES.presenceTimeoutMs)
  })

  it('upgrades a room saved by the previous version and keeps playing it', async () => {
    await startedGame()
    const code = sessions[0].code
    const loaded = (await store.load(code))!
    // Rewrite the stored room in the old shape ("hand" names, no mode or timer).
    const old = JSON.parse(JSON.stringify(loaded.room))
    for (const k of ['schema', 'playerCount', 'turnTimer', 'lastGame']) delete old[k]
    old.game.handNo = old.game.roundNo
    delete old.game.roundNo
    delete old.game.players
    expect(await store.save(old, loaded.version, Date.now() + 60_000)).toBe(true)

    const v = await viewOf(2)
    expect(v).toMatchObject({ playerCount: 6, lastGame: null, game: { roundNo: 1, phase: 'bidding' } })
    const saved = (await store.load(code))!.room
    expect(saved).toMatchObject({
      schema: 4, playerCount: 6, variant: 'chagdi', settings: { turnTimerEnabled: false, turnTimeoutSeconds: 30 }, scoreResets: [], notices: [],
      game: { roundNo: 1, players: 6 },
    })
    const first = v.game!.currentTurn!
    expect((await act(await bySeat(first), { type: 'pass' })).ok).toBe(true)
  })

  it('closes the room with final scores once it expires', async () => {
    await startedGame()
    t += RULES.roomTtlMs
    const res = await poll(2)
    expect(res.outcome).toMatchObject({ status: 'closed', info: { reason: 'expired' } })
    if (res.outcome?.status === 'closed') expect(res.outcome.info.players.map((p) => p.username).sort()).toEqual([...NAMES].sort())
  })
})
