import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const SRC_DIR = path.join(ROOT, 'src')

const DEFAULT_MAX_TS_LINES = 450

/**
 * Ratchet allowlist for legacy files exceeding 450 lines.
 * Values are hard ceilings (current line counts): files may shrink or be split, NEVER grow.
 * Phase 3 will split the heaviest services/hooks and remove them from this list.
 */
const LINE_LIMIT_ALLOWLIST = {
  'src/services/storage.ts': 1147,
  'src/hooks/useSleepAndCare.ts': 797,
  'src/hooks/usePetStore.ts': 794,
  'src/services/mathMemoryEngine.ts': 786,
  'src/services/resonanceField.ts': 745,
  'src/services/aiClient.ts': 722,
  'src/components/ChatRoom.tsx': 693,
  'src/hooks/usePetChat.ts': 666,
  'src/services/tools/builtinTools.ts': 613,
  'src/services/associativeMemory.ts': 604,
  'src/services/outingSpots.ts': 602,
  'src/components/notebook/MemoryTab.tsx': 596,
  'src/services/diaryService.ts': 535,
  'src/services/gpsRoamingService.ts': 527,
  'src/App.tsx': 514,
  'src/services/petSelfEngine.ts': 502,
  'src/services/gomokuEngine.ts': 492,
  'src/services/hippocampus.ts': 482,
  'src/services/navigationService.ts': 473,
  'src/styles/redesign-v2.css': 1326,
  'src/styles/chat.css': 735,
  'src/styles/app.css': 691,
  'src/styles/drawers.css': 679,
  'src/styles/atmosphere-mobile.css': 523,
}

const BANNED_PROMPT_META_PHRASES = [
  '別說都好',
  '別只說發呆',
  '別硬背',
  '別像報告',
  '別只說隨便',
]

const PROMPT_FILES_TO_CHECK = [
  'src/services/promptBuilder.ts',
  'src/services/petDesireEngine.ts',
  'src/services/resonanceField.ts',
]

function walkFiles(dir) {
  const out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...walkFiles(full))
    } else if (entry.isFile()) {
      out.push(full)
    }
  }
  return out
}

function countLines(content) {
  if (!content) return 0
  return content.endsWith('\n')
    ? content.slice(0, -1).split('\n').length
    : content.split('\n').length
}

const errors = []

// 1. Line-count ratchet check on src/**/*.{ts,tsx} and allowlisted CSS
for (const absPath of walkFiles(SRC_DIR)) {
  const rel = path.relative(ROOT, absPath).replace(/\\/g, '/')
  const isTest = /\.test\.[jt]sx?$/.test(rel)
  const isTs = /\.[jt]sx?$/.test(rel)
  const isCss = /\.css$/.test(rel)
  if (isTest) continue
  if (!isTs && !isCss) continue

  const content = fs.readFileSync(absPath, 'utf8')
  const lines = countLines(content)
  const limit = LINE_LIMIT_ALLOWLIST[rel] ?? (isTs ? DEFAULT_MAX_TS_LINES : Infinity)
  if (lines > limit) {
    errors.push(
      `[size] ${rel}: ${lines} lines exceeds limit ${limit}. Split into focused modules instead of expanding.`
    )
  }
}

// 2. Ensure allowlist has no stale entries for deleted/renamed files
for (const rel of Object.keys(LINE_LIMIT_ALLOWLIST)) {
  if (!fs.existsSync(path.join(ROOT, rel))) {
    errors.push(`[allowlist] Stale entry in LINE_LIMIT_ALLOWLIST: ${rel} does not exist.`)
  }
}

// 3. Naturalness Firewall: block regression of banned negative meta-instructions
for (const rel of PROMPT_FILES_TO_CHECK) {
  const absPath = path.join(ROOT, rel)
  if (!fs.existsSync(absPath)) continue
  const content = fs.readFileSync(absPath, 'utf8')
  for (const phrase of BANNED_PROMPT_META_PHRASES) {
    if (content.includes(phrase)) {
      errors.push(`[naturalness] ${rel} contains banned negative meta-instruction "${phrase}".`)
    }
  }
}

// 4. Storage Concurrency Invariant: never fire-and-forget full-store syncs
for (const folder of ['hooks', 'services']) {
  const dir = path.join(SRC_DIR, folder)
  if (!fs.existsSync(dir)) continue
  for (const absPath of walkFiles(dir)) {
    const rel = path.relative(ROOT, absPath).replace(/\\/g, '/')
    if (/\.test\.[jt]sx?$/.test(rel) || !/\.[jt]sx?$/.test(rel)) continue
    const content = fs.readFileSync(absPath, 'utf8')
    if (/void\s+syncChatTurnsStoreAsync\s*\(/.test(content)) {
      errors.push(
        `[storage-race] ${rel} uses unawaited "void syncChatTurnsStoreAsync(...)"; await it instead.`
      )
    }
  }
}

if (errors.length > 0) {
  console.error('Architecture guard FAILED:\n' + errors.map((e) => ` - ${e}`).join('\n'))
  process.exit(1)
}

console.log('Architecture guard passed (file limits & invariants OK).')
