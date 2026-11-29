import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    maxWorkers: 1,
    setupFiles: ['./test/helpers/vitest.setup.js'],
  },
})
