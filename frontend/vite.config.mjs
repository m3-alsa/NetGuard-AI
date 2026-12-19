import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    strictPort: true,
    headers: {
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
    proxy: { '/api': { target: process.env.API_TARGET || 'http://127.0.0.1:5050', changeOrigin: false, ws: true } },
  },
})
