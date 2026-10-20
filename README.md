# Chagdi

An online multiplayer version of the card game **Chagdi** for exactly six people: two teams of three, no bots.

- **Client:** React 19 + Vite + TypeScript (`client/`)
- **Server:** four small JSON endpoints (`/api/create`, `/api/join`, `/api/poll`, `/api/action`). They run as Vercel serverless functions (`api/`), or inside a plain Node server for local development and self-hosting (`server/index.ts`). The server holds the authoritative game state.
- **Storage:** Redis on Vercel (any `REDIS_URL`, or Upstash's REST API), or a local SQLite file (Node's built-in `node:sqlite`) when self-hosted. Rooms survive restarts and redeploys either way.
- **Live updates:** each client polls about once a second (every 3 seconds in a background tab).
- **Game logic:** pure TypeScript with no React or network code (`shared/game/`). It is shared by the client and server and covered by Vitest tests.

## Quick start

Requires **Node.js 22**.

```bash
npm install
npm run dev        # API server on :3001 (SQLite in ./data) and Vite on :5173
```

Open http://localhost:5173. To play alone while testing, open six browser profiles or private windows. Each one needs its own localStorage, because that is where the player token lives.

| Script              | What it does                                                         |
|---------------------|----------------------------------------------------------------------|
| `npm run dev`       | Local API server (auto-restarts on change) + Vite dev server          |
| `npm test`          | All Vitest suites: game rules, lobby, and the server API on SQLite    |
| `npm run typecheck` | `tsc --noEmit` over client, server, API and shared code               |
| `npm run lint`      | ESLint                                                                |
| `npm run build`     | Type-check, then build the client into `dist/client` (what Vercel runs) |
| `npm start`         | Self-hosted production server: serves `dist/client` and `/api` on one port |

## Deploying to Vercel

1. Push the repo to GitHub and import it in Vercel. `vercel.json` already sets the build command (`npm run build`), the output directory (`dist/client`) and the functions in `api/`. No framework preset is needed.
2. Give it a Redis database, using **one** of these:
   - **You have a `REDIS_URL`** (`redis://…` or `rediss://…`, from Redis Cloud, Upstash, Aiven, your own server, etc.): in the Vercel project open **Settings → Environment Variables**, add `REDIS_URL` with that value, and tick Production, Preview and Development. If you added Redis through Vercel's **Storage** tab, Vercel may already have created this variable for you; check the list.
   - **Upstash REST credentials:** set `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`, or the `KV_REST_API_URL` + `KV_REST_API_TOKEN` that Vercel's Upstash integration adds.

   If both are set, `REDIS_URL` wins.
3. Redeploy (**Deployments → ⋯ → Redeploy**). Environment variables only reach deployments made after they were added.

Without a database configured, the API answers every request with "No database configured…" instead of failing silently.

Command-line alternative: `npm i -g vercel`, `vercel link`, `vercel env add REDIS_URL` (paste the URL when asked), then `vercel --prod`.

**Free-tier budget.** Each player polls about once a second while the tab is visible. An hour of a six-player game is about 22,000 function calls and about 22,000 Redis commands, since every poll is a single Lua script call, plus one more per move. Vercel Hobby's monthly allowance covers dozens of game-hours. If your Redis plan meters commands (as Upstash's free tier does), check its monthly limit; a Redis plan billed by memory, like Redis Cloud's free 30 MB database, has no command limit to worry about. Each room takes only a few kilobytes. To trade responsiveness for quota, raise `pollIntervalMs` in [shared/game/rules.ts](shared/game/rules.ts).

## Self-hosting (Docker / VPS)

The Node server serves the built client and the same `/api` routes on one port. It uses SQLite by default, or Redis if `REDIS_URL` (or the Upstash REST variables) is set.

```bash
docker build -t chagdi .
docker run -d --name chagdi -p 3001:3001 -v chagdi-data:/data chagdi
```

Without Docker: `npm ci && npm run build && PORT=3001 DB_PATH=/var/lib/chagdi/chagdi.db npm start`. Put it behind any reverse proxy; no WebSocket setup is needed. With SQLite, run a single instance on a persistent disk. `GET /healthz` returns `{ ok: true }`.

| Env var | Default | Meaning |
|---|---|---|
| `REDIS_URL` | (none) | Use Redis over TCP (`redis://` or TLS `rediss://`). Either this or the Upstash REST pair is required on Vercel. |
| `UPSTASH_REDIS_REST_URL` / `_TOKEN` (or `KV_REST_API_URL` / `_TOKEN`) | (none) | Use Upstash's HTTP API instead |
| `DB_PATH` | `./data/chagdi.db` | SQLite file when Redis isn't configured |
| `PORT` | `3001` | Self-hosted server port |
| `NODE_ENV` | (none) | `production` makes the self-hosted server serve `dist/client` |

On Windows, `npm start` won't work as written because it sets `NODE_ENV` inline. Use WSL or Docker.

Game constants live in one place, [shared/game/rules.ts](shared/game/rules.ts). They include the scores, the min/max bid, the 48-hour room lifetime, the poll interval and presence timeout, and the deal animation pauses.

## How it works

```
api/                Vercel functions, one line each, calling server/api.ts
server/
  service.ts        create / join / poll / action: load → reconcile → apply → compare-and-set
  api.ts            HTTP status mapping, store selection from env, the Vercel handler
  redisStore.ts     Redis store over TCP (ioredis) or Upstash REST; Lua scripts, one command per call
  sqliteStore.ts    SQLite store for local and self-hosted use
  index.ts          self-hosted Express server
shared/game/        pure rules: cards, hand state machine, rooms/lobby, per-player views
  rules.ts          every tunable number
  game.ts           createDeck … dealInitial, placeBid, callHalfCourt, pass, chooseTrump,
                    chooseBlindTrump, dealRest, revealBlindTrump, callFullCourt,
                    declineFullCourt, getLegalMoves, playCard, resolveTrick, scoreHand
  room.ts           lobby/teams, assignSeats, startGame, applyGameAction, runDueSteps
  view.ts           buildRoomView: what one player is allowed to see
shared/protocol.ts  API request/response types
client/src/         React UI (useRoom.ts does the polling)
```

- **Server authority.** Clients send intentions such as `{ type: 'play', card: 'QS' }`. The server checks each one against the shared rules and returns the player's fresh view.
- **Hidden information.** `buildRoomView` sends a player only their own hand and the card counts of the others. The only other card it ever reveals is the blind-trump card, once revealed. Tests check this.
- **Simultaneous requests.** Serverless instances share no memory, so every change is a compare-and-set on the room's version number: in Redis, inside a Lua script; in SQLite, an `UPDATE … WHERE version = ?`. If two players call Full court at the same moment, one save wins. The other request reloads, finds full court already called, and the rules reject it. A test fires four calls at once against both stores and checks that exactly one is accepted.
- **Presence and pausing.** Every poll records "seen at" for that player. A player who hasn't polled for 20 seconds shows as "(disconnected)" and the game pauses. Their next poll, after a refresh or a fresh visit with the token saved in localStorage, puts them back in the same seat and resumes the game.
- **No timers.** Serverless functions can't run background timers, so the server records when the next automatic step is due (each deal, the blind-trump pick). The first request after that moment performs the step. Clients poll every second, so the steps happen on time.
- **Expiry.** Rooms close 48 hours after creation. The next request after that shows everyone the final team scores. Room keys expire in Redis 10 minutes after closing (or 48 h 10 min after creation if nobody returns), so no cleanup job is needed. The self-hosted SQLite server purges expired rooms every 15 minutes. The host's "End room" closes the room immediately and shows final scores to all six. Every client counts down the time left and shows a warning during the last hour.
- **Randomness.** The server shuffles the deck, picks the first dealer and makes the blind trump pick with `crypto.randomInt`.

### Testing the Redis store locally

The server tests also run against Redis when `TEST_REDIS_URL` is set, and against Upstash's REST API when `TEST_UPSTASH_URL` and `TEST_UPSTASH_TOKEN` are set:

```bash
docker run -d --name chagdi-redis -p 6379:6379 redis:7-alpine
TEST_REDIS_URL=redis://localhost:6379 npm test
```

To also cover the REST path, run Upstash's [serverless-redis-http](https://github.com/hiett/serverless-redis-http) proxy in front of the same Redis and point `TEST_UPSTASH_URL` / `TEST_UPSTASH_TOKEN` at it.

---

## Rules of Chagdi

### Players and teams
- Exactly 6 players in two fixed teams of 3. Teammates sit alternately: Team A in seats 1, 3, 5 and Team B in seats 2, 4, 6. Teams never change for the life of the room.
- All points belong to the team. Team scores carry over from hand to hand and can go negative.
- The first dealer is chosen at random. The deal then rotates clockwise each hand.
- The game has no end. Hands continue until the host ends the room or it expires after 48 hours.

### Deck
- A standard 52-card deck with the four 2s removed, leaving 48 cards.
- Card rank, high to low: **A K Q J 10 9 8 7 6 5 4 3**.

### 1. First deal
Each player gets 4 cards.

### 2. Bidding
Bidding starts with the player on the dealer's left and goes clockwise once around the table, ending with the dealer. On your turn you may:
- **bid** the number of tricks (out of 8) your team will win: at least **5**, at most **8**, and higher than the current highest bid;
- call **Half court**, which outranks any number bid and ends the bidding immediately; or
- **pass**.

If a number bid wins, the highest bidder chooses trump (one of the 4 suits) and play continues with the second deal.

**Forced dealer bid.** If all five players before the dealer pass, the dealer cannot pass. They must bid 5 or call Half court. After a forced bid of 5, the dealer chooses one of two ways to set trump:
- **Choose trump:** pick any suit now, as normal.
- **Blind trump:** pick nothing now. After the second deal, one of the dealer's 4 newly dealt cards is chosen at random and shown face-up to the whole table, and its suit becomes trump. The card stays in the dealer's hand and is played normally. Blind trump exists only for the forced dealer bid of 5.

### Half court
- The declarer chooses a trump suit or **no trump**.
- The declarer's team must win **all 4 tricks** using only the 4 cards each player already holds. There is no second deal.
- The declarer leads the first trick, and the winner of each trick leads the next.
- If the opposing team wins any trick, the half court fails immediately and the hand ends.
- Scoring: **+10** to the declarer's team if made, **-20** if failed.

### 3. Second deal (number bids only)
Each player gets their remaining 4 cards, for 8 each. With blind trump, the random trump card is revealed now.

### 4. Full court call
After the second deal and before any card is played, all six players see **Full court** and **No full court** at the same time.
- The first player to press Full court gets it, and everyone else's buttons close.
- Play starts once someone calls Full court or all six have pressed No full court.
- The full court declarer may keep the current trump, change to another suit, or choose no trump. Their team must win **all 8 tricks**, and the declarer leads the first trick.
- Full court replaces the number bid, so the original bid is not scored.
- If the opposing team wins any trick, the full court fails immediately.
- Scoring: **+20** if made, **-40** if failed.

### 5. Trick play
- In a normal hand, the player on the dealer's left leads the first trick.
- You must follow the suit led if you can. If you can't, you may play any card, trump or not.
- The highest trump played wins the trick. If no trump was played, or the hand has no trump, the highest card of the suit led wins.
- The winner of a trick leads the next.

### Scoring

| Contract   | Made | Failed |
|------------|------|--------|
| Number bid | +5   | -10    |
| Half court | +10  | -20    |
| Full court | +20  | -40    |

- A number bid is made when the bidding team wins at least as many tricks as it bid.
- The forced dealer bid of 5 scores like any number bid, with either chosen or blind trump.
- Only the team holding the contract scores. The other team's score never changes on that hand.
