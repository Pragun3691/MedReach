import { defineConfig } from 'vitest/config'

export default defineConfig({
  // Database tests require an explicitly supplied target, never a local env file.
  envDir: false,
  test: {
    maxWorkers: 1,
    setupFiles: ['./test/helpers/vitest.setup.js'],
  },
})
