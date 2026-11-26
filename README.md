# Chagdi

An online multiplayer version of the card game **Chagdi** for six players (two teams of three) or four players (two teams of two), plus the related game **28** for four players. No bots.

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

Open http://localhost:5173. To play alone while testing, open four or six browser profiles or private windows. Each one needs its own localStorage, because that is where the player token lives.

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

**Free-tier budget.** Each player polls about once a second while the tab is visible. An hour of a six-player game (two-thirds of that with four players) is about 22,000 function calls and about 22,000 Redis commands, since every poll is a single Lua script call, plus one more per move. Vercel Hobby's monthly allowance covers dozens of game-hours. If your Redis plan meters commands (as Upstash's free tier does), check its monthly limit; a Redis plan billed by memory, like Redis Cloud's free 30 MB database, has no command limit to worry about. Each room takes only a few kilobytes. To trade responsiveness for quota, raise `pollIntervalMs` in [shared/game/rules.ts](shared/game/rules.ts).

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

Game constants live in one place, [shared/game/rules.ts](shared/game/rules.ts). `MODES` holds the values that differ between the 6- and 4-player games (deal sizes, tricks per round, min/max/forced bid, half and full court tricks), and every rule function reads from it. `RULES` holds everything shared: the scores, the turn timer's default length (`turnTimeoutSeconds`, 30) and the lengths the host can pick (`turnTimeoutOptions`), the autoplay delay, the 48-hour room lifetime, the poll interval and presence timeout, and the deal animation pauses.

## How it works

```
api/                Vercel functions, one line each, calling server/api.ts
server/
  service.ts        create / join / poll / action: load → reconcile → apply → compare-and-set
  api.ts            HTTP status mapping, store selection from env, the Vercel handler
  redisStore.ts     Redis store over TCP (ioredis) or Upstash REST; Lua scripts, one command per call
  sqliteStore.ts    SQLite store for local and self-hosted use
  index.ts          self-hosted Express server
shared/game/        pure rules: cards, round state machine, rooms/lobby, per-player views
  twentyEight.ts    28's 32-card deck, ranking and card points (its round flow is in game.ts)
  rules.ts          every tunable number; MODES has the per-player-count values
  game.ts           startRound, dealInitial, placeBid, callHalfCourt, pass, chooseTrump,
                    chooseBlindTrump, dealRest, revealBlindTrump, callFullCourt,
                    declineFullCourt, getLegalMoves, playCard, resolveTrick, scoreRound
  room.ts           lobby/teams, assignSeats, startGame, endGame, applyGameAction,
                    the turn timer (timeoutMove), runDueSteps
  view.ts           buildRoomView: what one player is allowed to see
  migrate.ts        upgrades rooms stored by older versions
shared/protocol.ts  API request/response types
client/src/         React UI (useRoom.ts does the polling)
```

- **Server authority.** Clients send intentions such as `{ type: 'play', card: 'QS' }`. The server checks each one against the shared rules and returns the player's fresh view.
- **Hidden information.** `buildRoomView` sends a player only their own hand and the card counts of the others. The only other card it ever reveals is the blind-trump card, once revealed. Tests check this.
- **Simultaneous requests.** Serverless instances share no memory, so every change is a compare-and-set on the room's version number: in Redis, inside a Lua script; in SQLite, an `UPDATE … WHERE version = ?`. If two players call Full court at the same moment, one save wins. The other request reloads, finds full court already called, and the rules reject it. A test fires four calls at once against both stores and checks that exactly one is accepted.
- **Presence and pausing.** Every poll records "seen at" for that player. A player who hasn't polled for 20 seconds shows as "(disconnected)" and the game pauses. Their next poll, after a refresh or a fresh visit with the token saved in localStorage, puts them back in the same seat and resumes the game.
- **No timers.** Serverless functions can't run background timers, so the server records when the next automatic step is due: each deal, the blind-trump pick, the current turn's timeout, or an autoplay. The first request after that moment performs the step. Clients poll every second, so the steps happen on time (within about a second). Clients only display the countdown; the server decides when time is up.
- **Turn timer.** The room stores a timer keyed to the decision the table is waiting on (whose turn, which trick, which bid). Any move changes the key, which starts a new clock under the room's current timer setting. With the timer off, the clock is "untimed" and never fires. A settings change never touches the current key's clock, which is why changes apply from the next turn. While the game is paused for a disconnect, the timer stores the time left instead of a deadline. On resume the player gets that time back, and always at least 5 seconds.
- **Stored data.** Each room records a `schema` number. When a room saved by an older version is loaded, [migrate.ts](shared/game/migrate.ts) upgrades it and the next save stores the new shape. Schema 2 renamed hands to rounds and added the player count, the turn timer and the last game's score. Schema 4 added the game variant (every older room is Chagdi) and 28's round fields. Schema 3 added the host settings (timer off by default for existing rooms too), score-reset markers and host announcements.
- **Expiry.** Rooms close 48 hours after creation. The next request after that shows everyone the final team scores. Room keys expire in Redis 10 minutes after closing (or 48 h 10 min after creation if nobody returns), so no cleanup job is needed. The self-hosted SQLite server purges expired rooms every 15 minutes. Every client counts down the time left and shows a warning during the last hour. The 48-hour expiry is the only way a room is deleted.
- **End game.** The host's **End game** button shows everyone the final team scores and then returns all players to the lobby of the same room. Nobody is disconnected. Names and teams are kept (players can still switch), scores and round history reset, and the lobby shows the previous result ("Last game: Team A 25 - Team B 10") until the next game is ended.
- **Host settings.** The host is the room's admin, and the server rejects host actions from anyone else. In the lobby the host sets the **Turn timer** (on or off, 15/30/60/90 seconds). During a game, the gear icon in the turn banner opens the same timer controls and **Reset score**. Every player gets a short announcement, such as "Tarun turned the turn timer on (30s)" or "Tarun reset the score", and the current setting shows as "Timer: Off" / "Timer: 30s" under Round details.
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

A **round** is one full deal: deal, bid, play all the tricks, score. A **trick** is one card from each player.

### Players and teams
- The host picks the mode when creating the room: **6 players (3 vs 3)** or **4 players (2 vs 2)**. The game starts only when the room is full and both teams are even.
- Teammates sit alternately. With 6 players, Team A sits in seats 1, 3, 5 and Team B in 2, 4, 6. With 4 players, Team A sits in seats 1, 3 and Team B in 2, 4. Teams are fixed for the whole game.
- All points belong to the team. Team scores carry over from round to round and can go negative.
- The first dealer is chosen at random. The deal then rotates clockwise each round.
- A game has no set end. Rounds continue until the host ends the game, which returns everyone to the lobby, or the room expires after 48 hours.

### Deck
- A standard 52-card deck with the four 2s removed, leaving 48 cards, in both modes.
- Card rank, high to low: **A K Q J 10 9 8 7 6 5 4 3**.

### What changes with 4 players

Every rule below works the same in both modes. Only these numbers change:

| Setting                 | 6 players       | 4 players       |
|-------------------------|-----------------|-----------------|
| Cards per player        | 8               | 12              |
| First deal (before bid) | 4               | 6               |
| Second deal             | 4               | 6               |
| Tricks per round        | 8               | 12              |
| Minimum bid             | 5               | 7               |
| Maximum bid             | 8               | 12              |
| Forced dealer bid       | 5               | 7               |
| Half court: win all     | 4 tricks        | 6 tricks        |
| Full court: win all     | 8 tricks        | 12 tricks       |
| Blind trump picked from | dealer's next 4 | dealer's next 6 |

Below, numbers are written as *6-player / 4-player*.

### 1. First deal
Each player gets 4 / 6 cards.

### 2. Bidding
Bidding starts with the player on the dealer's left and goes clockwise once around the table, ending with the dealer. On your turn you may:
- **bid** the number of tricks (out of 8 / 12) your team will win: at least **5 / 7**, at most **8 / 12**, and higher than the current highest bid;
- call **Half court**, which outranks any number bid and ends the bidding immediately; or
- **pass**.

If a number bid wins, the highest bidder chooses trump (one of the 4 suits) and play continues with the second deal.

**Forced dealer bid.** If every player before the dealer passes, the dealer cannot pass. They must bid the minimum (5 / 7) or call Half court. After a forced bid, the dealer chooses one of two ways to set trump:
- **Choose trump:** pick any suit now, as normal.
- **Blind trump:** pick nothing now. After the second deal, one of the dealer's 4 / 6 newly dealt cards is chosen at random and shown face-up to the whole table, and its suit becomes trump. The card stays in the dealer's hand and is played normally. Blind trump exists only for the forced dealer bid.

### Half court
- The declarer chooses a trump suit or **no trump**.
- **The declarer plays alone for their team.** Their teammates sit out and play no cards this round. Each trick is the declarer plus every player on the opposing team: **4 cards a trick with 6 players, 3 with 4 players**.
- Turn order still goes clockwise, skipping the declarer's teammates.
- The declarer must personally win **all 4 / 6 tricks**, using only the cards from the first deal. There is no second deal.
- The declarer leads the first trick, and the winner of each trick leads the next.
- If an opponent wins any trick, the half court fails immediately and the round ends.
- Scoring: **+10** to the declarer's team if made, **-20** if failed.
- Full court is different: the whole team plays.

### 3. Second deal (number bids only)
Each player gets their remaining 4 / 6 cards, for 8 / 12 each. With blind trump, the random trump card is revealed now.

### 4. Full court call
After the second deal and before any card is played, every player sees **Full court** and **No full court** at the same time.
- The first player to press Full court gets it, and everyone else's buttons close.
- Play starts once someone calls Full court or every player has pressed No full court.
- The full court declarer may keep the current trump, change to another suit, or choose no trump. Their team must win **all 8 / 12 tricks**, and the declarer leads the first trick.
- Full court replaces the number bid, so the original bid is not scored.
- If the opposing team wins any trick, the full court fails immediately.
- Scoring: **+20** if made, **-40** if failed.

### 5. Trick play
- In a number-bid round, the player on the dealer's left leads the first trick.
- You must follow the suit led if you can. If you can't, you may play any card, trump or not.
- The highest trump played wins the trick. If no trump was played, or the round has no trump, the highest card of the suit led wins.
- The winner of a trick leads the next.

**Early end.** In a number-bid round, the round ends as soon as the non-bidding team has won enough tricks that the bid can no longer be made: when the non-bidding team's tricks reach *tricks per round + 1 - bid* (6 players: 9 - bid; 4 players: 13 - bid). The bid is scored as failed, and the round summary gives the reason, for example "Team B won 4 tricks - Team A's bid of 5 can no longer be made".

### Turn timer
- The timer is **off by default**. The host can turn it on and choose **15, 30, 60 or 90 seconds** per decision (default 30), in the lobby or from the gear menu during a game. A change made mid-game takes effect from the next turn.
- With the timer off there is no countdown and nobody is ever moved for. Autoplay (below) still works.
- With the timer on, everyone sees the countdown on the active player's seat and in the turn banner. When time runs out, the server makes a random legal move for that player and tells the table, for example "Time's up - a random card was played for Tarun":
  - **Card play:** a random legal card.
  - **Bidding:** Pass. On the forced dealer bid: the minimum bid with blind trump.
  - **Trump choice** (bidder, half court or full court declarer): a random suit.
  - **Full court call:** "No full court" for everyone who hasn't answered. The whole table shares one clock for this call.
- The timer pauses while the game is paused for a disconnected player.
- **Autoplay:** if you have exactly one legal card, it is played for you after about a second, marked "Auto-played (only legal card)". This includes the last card of each round.

### Resetting the score
- During a game the host can choose **Reset score** from the gear menu, after confirming "Reset both team scores to 0? This can't be undone."
- Both team scores go to 0 immediately. The round history is kept, with a marker row "Score reset by Tarun". Running totals restart from 0 after it.
- A round in progress carries on normally, and its result is added to the fresh scores.

### Scoring

| Contract   | Made | Failed |
|------------|------|--------|
| Number bid | +5   | -10    |
| Half court | +10  | -20    |
| Full court | +20  | -40    |

Scoring is the same with 4 and 6 players.

- A number bid is made when the bidding team wins at least as many tricks as it bid.
- The forced dealer bid scores like any number bid, with either chosen or blind trump.
- Only the team holding the contract scores. The other team's score never changes in that round.

---

## Rules of 28

When creating a room the host can pick **28 (2 vs 2)** instead of Chagdi. It uses the same lobby, seating (partners opposite: Team A in seats 1 and 3), turn timer, host settings, pause and End game as Chagdi. The values below live in `TWENTY_EIGHT` in [rules.ts](shared/game/rules.ts).

### Cards and points
- 32 cards: 7 up to Ace in each suit.
- Rank, high to low: **J 9 A 10 K Q 8 7**.
- Card points: **J 3, 9 2, A 1, 10 1**, all others 0, so **28** points in the deck.

### Deal and bidding
- 4 cards each, then bidding, then 4 more each (8 in all).
- Bidding starts left of the dealer and goes clockwise. On your turn: **bid** 16-28 points (higher than the current bid), call **Half court**, or **pass**. Bidding continues until the three players after the highest bid have all passed, so a player who passed earlier may bid again.
- If the first three players pass, the dealer must bid 16 (or call Half court), and that ends the bidding.

### Hidden trump
- The winning bidder chooses trump in secret, before the second deal: they place a card of the trump suit **face down** (it leaves their hand), or choose **no trump** (no card).
- While trump is hidden, a player who **can't follow the suit led** may **ask for trump**. It is then shown to everyone, the face-down card goes back to its owner, and the player who asked must play a trump if they have one. They may also just play any card without asking.
- A trump-suit card played **before** the reveal does not count as a trump. After the reveal, trumps beat the suit led.
- If the bidder has only the face-down card left, it is revealed and played automatically.
- Trump can change only when someone calls Full court (below).

### No trump: a temporary trump each trick
With no trump, the **first card of each trick sets a temporary trump**: no other suit can win that trick, and the highest card of that suit (by 28 ranking) wins. The winner leads the next trick, and their first card sets the next temporary trump. Follow-suit rules still apply.

### Half court (±2)
- Called instead of a bid; it ends the bidding. The caller's partner **sits out** for the whole round and can make no moves.
- The caller picks a hidden trump from their own **4 cards**, or no trump. There is no second deal: the other 16 cards are never dealt.
- **3 players, 4 tricks, 12 cards.** The caller leads, the winner of each trick leads the next, and the caller must win **all 4** tricks personally. It fails as soon as an opponent wins a trick.
- **+2** if made, **-2** if not. The other team's score never changes.

### Full court (±4)
- After the second deal, before any card is played, any player may call Full court (first call wins; everyone else answers No full court).
- All four play all 8 tricks. The caller's team must collect **all 28 points**; the target is always 28. It fails as soon as the other team takes any points (a trick with no points in it doesn't count).
- The caller may **keep** the hidden trump (still hidden, still the bidder's card), or choose a new hidden trump: another face-down card from their own hand, or no trump. The old face-down card goes back to its owner.
- **+4** if made, **-4** if not. The original bid is not scored.

### K-Q (once per round)
- In a normal bid, a player holding both the **King and Queen of trump** may show them together once trump has been revealed and their team has won at least one trick.
- The bidding team declaring lowers its target by **4**; the other team declaring raises it by **4**. The target stays within **16-28**.
- Only **one** K-Q declaration per round, by anyone. Not available in half court or full court.

### Scoring

| Mode | Active players | Cards used | Tricks | Objective | Score |
|---|---:|---:|---:|---|---:|
| Normal 28 | 4 | 32 | 8 | Reach the bid in card points | ±1 |
| Half court | 3 | 12 | 4 | Win all 4 tricks | ±2 |
| Full court | 4 | 32 | 8 | Collect all 28 points | ±4 |

Only the contract team's score changes.
