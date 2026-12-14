import { execSync } from 'node:child_process'
import fs from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

let pkgVersion = '0.0.0'
try {
  const pkg = JSON.parse(fs.readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
    version?: string
  }
  if (pkg.version) pkgVersion = pkg.version
} catch {
  // ignore
}

let gitCommit = 'dev'
try {
  gitCommit = execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() || 'dev'
} catch {
  // ignore
}

export default defineConfig({
  base: './',
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(pkgVersion),
    __APP_GIT_COMMIT__: JSON.stringify(gitCommit),
    __APP_BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  test: {
    // Service tests run in node; component/hook tests opt in with `// @vitest-environment jsdom`.
    environment: 'node',
  },
})
