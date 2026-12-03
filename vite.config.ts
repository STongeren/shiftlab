import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// base './' so dist/index.html opens from a file location without a server.
export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './tests/setup.ts',
  },
})
