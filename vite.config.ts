import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const SERVER_PORT = process.env.SERVER_PORT ?? '3001'

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': `http://localhost:${SERVER_PORT}`,
    },
  },
})
