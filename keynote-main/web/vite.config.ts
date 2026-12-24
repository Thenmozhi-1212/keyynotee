import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
// In development, /api is forwarded to the Keynote API, so the session cookie stays on one address.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000' } } },
  preview: { proxy: { '/api': { target: process.env.API_PROXY_TARGET ?? 'http://localhost:3000' } } },
})
