import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  root: 'src/phone',
  base: './',
  plugins: [react()],
  build: {
    outDir: resolve('dist/phone'),
    emptyOutDir: true
  },
  server: {
    port: 5174
  }
})
