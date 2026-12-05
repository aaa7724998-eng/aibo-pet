import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  plugins: [react()],
  test: {
    // Service tests run in node; component/hook tests opt in with `// @vitest-environment jsdom`.
    environment: 'node',
  },
})
