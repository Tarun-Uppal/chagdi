// Self-hosted server for local development, Docker or a VPS: the same API as
// the Vercel functions, plus the built client in production.

import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { RULES } from '../shared/game/index.ts'
import type { ApiName } from '../shared/protocol.ts'
import { API_NAMES, handleApi, storeFromEnv } from './api.ts'
import { createService } from './service.ts'
import { SqliteStore } from './sqliteStore.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const port = Number(process.env.PORT ?? 3001)
const store = await storeFromEnv({ ...process.env, DB_PATH: process.env.DB_PATH ?? join(root, 'data/chaggdi.db') })
const service = createService({ store })

const app = express()
app.use(express.json({ limit: '64kb' }))
app.get('/healthz', (_req, res) => { res.json({ ok: true, store: store.constructor.name }) })
app.post('/api/:name', async (req, res) => {
  const name = req.params.name as ApiName
  if (!API_NAMES.includes(name)) {
    res.status(404).json({ ok: false, error: 'Unknown endpoint' })
    return
  }
  const result = await handleApi(service, name, req.body)
  res.status(result.status).set('cache-control', 'no-store').json(result.body)
})

const staticDir = join(root, 'dist/client')
if (process.env.NODE_ENV === 'production' && existsSync(staticDir)) {
  app.use(express.static(staticDir))
  app.get('/{*splat}', (_req, res) => { res.sendFile(join(staticDir, 'index.html')) })
}

// Redis expires rooms on its own; SQLite needs a periodic sweep.
if (store instanceof SqliteStore) {
  setInterval(() => store.purge(Date.now()), RULES.cleanupIntervalMs).unref()
}

app.listen(port, () => {
  console.log(`Chaggdi server listening on http://localhost:${port} (${store.constructor.name})`)
})
