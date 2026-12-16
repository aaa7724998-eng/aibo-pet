import type { PetAppState } from '../types/pet'
import { isFallbackDiaryEntry } from './diaryFallback'
import { isStaleEpisode, type HippocampusSelection } from './hippocampus'
import type { MemoryRecallIntent } from './hippocampusLexical'
import { getMemorySubject } from './memoryPerspective'
import { CURRENT_MEMORY_RULE_VERSION } from './storage/defaults'
import type { ExecutiveOutcome } from './tools/types'
import {
  computeBackgroundModelStats,
  loadDailyUsage,
  type BackgroundModelHealthSummary,
  type DailyUsageStore,
} from './usageTracker'

const DEBUG_TRACE_KEY = 'aibo_pet_debug_trace_v1'
const MAX_DEBUG_EVENTS = 80
const MAX_RECENT_PROMPTS = 10

export interface PromptSnapshot {
  at: number
  turnId: string
  kind: 'chat' | 'proactive'
  modelUsed?: string
  chars: number
  shed: string[]
  systemPrompt: string
}

export type DebugEvent =
  | {
      kind: 'chat_turn'
      at: number
      turnId: string
      userPreview: string
      recallIntent: MemoryRecallIntent | null
      coreMemoryIds: string[]
      recalledMemoryIds: string[]
      wovenCount: number
      hasQueryVector: boolean
      ranTools: string[]
      usedExecutiveLlm: boolean
      modelUsed?: string
      fellBackFrom?: string
      promptChars?: number
      promptShed?: string[]
      mentionedIds?: string[]
      ingestSummary?: {
        ownerAction: 'added' | 'reinforced' | 'dropped'
        ownerId?: string
        petAction: 'added' | 'reinforced' | 'dropped'
        petId?: string
      } | null
      latencyMs: number
      error?: string
    }
  | {
      kind: 'proactive_turn'
      at: number
      turnId: string
      firedAtomIds: string[]
      pressure: number
      topicSeed: string
      modelUsed?: string
      promptChars?: number
      promptShed?: string[]
      mentionedIds?: string[]
      latencyMs: number
      error?: string
    }
  | {
      kind: 'diary_gen'
      at: number
      dateKey: string
      origin: 'auto' | 'manual'
      usedFallback: boolean
      modelUsed?: string
      error?: string
    }
  | {
      kind: 'llm_fallback'
      at: number
      scope: 'chat' | 'lightweight' | 'embed'
      fromModel: string
      toModel?: string
      status?: number
      error: string
    }
  | {
      kind: 'memory_migration'
      at: number
      trigger: 'auto_upgrade' | 'manual_rebuild' | 'manual_organize'
      fromRuleVersion: number
      toRuleVersion: number
      addedCount: number
      reinforcedCount: number
      upgradedCount: number
      totalAfter: number
    }
  | {
      kind: 'memory_consolidation'
      at: number
      trigger: 'auto_daily' | 'sleep' | 'manual'
      usedLlm: boolean
      refinedCount: number
      droppedCount?: number
      newLinksAdded: number
      supersededCount: number
      resolvedExpiredLoops: number
      error?: string
    }

export interface BackupDebugEnvelope {
  meta: {
    exportedAt: string
    exportedAtLocal: string
    timezone: string
    appVersion: string
    gitCommit: string
    buildTime: string
    memoryRuleVersion: number
    latestMemoryRuleVersion: number
    platform: string
    hasGeminiKey: boolean
    hasCompatKey: boolean
  }
  health: {
    turnsTotal: number
    proactiveTurns: number
    errorTurns: number
    likedTurns: number
    needsFixTurns: number
    memoriesTotal: number
    ownerMemories: number
    petMemories: number
    pinnedCoreMemories: number
    vectorizedMemories: number
    missingVectorMemories: number
    staleMemoriesCount: number
    supersededMemoriesCount: number
    crossSubjectLinkBugs: number
    diaryTotal: number
    diaryFallbackCount: number
    sleepSessions: number
    openWishes: number
    dailyApiUsage: DailyUsageStore
    backgroundLlmHealth: BackgroundModelHealthSummary
  }
  events: DebugEvent[]
  recentPrompts: PromptSnapshot[]
}

interface DebugTraceStore {
  events: DebugEvent[]
  recentPrompts: PromptSnapshot[]
}

let memoryTraceCache: DebugTraceStore | null = null

export function sanitizeDebugText(text: string): string {
  return text
    .replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED_KEY]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
}

function readTraceStore(): DebugTraceStore {
  if (memoryTraceCache) return memoryTraceCache
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(DEBUG_TRACE_KEY)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DebugTraceStore>
        memoryTraceCache = {
          events: Array.isArray(parsed.events) ? parsed.events.slice(-MAX_DEBUG_EVENTS) : [],
          recentPrompts: Array.isArray(parsed.recentPrompts)
            ? parsed.recentPrompts.slice(-MAX_RECENT_PROMPTS)
            : [],
        }
        return memoryTraceCache
      }
    } catch {
      // ignore storage errors
    }
  }
  memoryTraceCache = { events: [], recentPrompts: [] }
  return memoryTraceCache
}

function persistTraceStore(store: DebugTraceStore): void {
  memoryTraceCache = store
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEBUG_TRACE_KEY, JSON.stringify(store))
    } catch {
      // ignore quota / storage errors
    }
  }
}

export function resetDebugTraceForTests(): void {
  memoryTraceCache = { events: [], recentPrompts: [] }
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(DEBUG_TRACE_KEY)
    } catch {
      // ignore
    }
  }
}

export function loadDebugTrace(): DebugTraceStore {
  const s = readTraceStore()
  return { events: [...s.events], recentPrompts: [...s.recentPrompts] }
}

export function recordDebugEvent(event: DebugEvent): void {
  const sanitized = { ...event } as Record<string, unknown>
  if (typeof sanitized.error === 'string') {
    sanitized.error = sanitizeDebugText(sanitized.error).slice(0, 240)
  }
  if (typeof sanitized.topicSeed === 'string') {
    sanitized.topicSeed = sanitizeDebugText(sanitized.topicSeed).slice(0, 140)
  }
  if (typeof sanitized.userPreview === 'string') {
    sanitized.userPreview = sanitizeDebugText(sanitized.userPreview).slice(0, 60)
  }
  const cur = readTraceStore()
  persistTraceStore({
    events: [...cur.events, sanitized as DebugEvent].slice(-MAX_DEBUG_EVENTS),
    recentPrompts: cur.recentPrompts,
  })
}

export function recordPromptSnapshot(snap: PromptSnapshot): void {
  const cleanSnap: PromptSnapshot = {
    ...snap,
    systemPrompt: sanitizeDebugText(snap.systemPrompt),
  }
  const cur = readTraceStore()
  persistTraceStore({
    events: cur.events,
    recentPrompts: [...cur.recentPrompts, cleanSnap].slice(-MAX_RECENT_PROMPTS),
  })
}

export function recordChatTurnDebug(params: {
  turnId: string
  userText: string
  recall: Pick<HippocampusSelection, 'core' | 'recalled' | 'wovenHints' | 'queryVector' | 'recallIntent'>
  exec?: Pick<ExecutiveOutcome, 'ranTools' | 'usedExecutiveLlm'>
  res?: {
    modelUsed: string
    fellBackFrom?: string
    systemPromptUsed?: string
    promptShed?: string[]
  }
  ingestSummary?: {
    ownerAction: 'added' | 'reinforced' | 'dropped'
    ownerId?: string
    petAction: 'added' | 'reinforced' | 'dropped'
    petId?: string
  } | null
  mentionedIds?: string[]
  latencyMs: number
  error?: string
}): void {
  const at = Date.now()
  if (params.res?.systemPromptUsed) {
    recordPromptSnapshot({
      at,
      turnId: params.turnId,
      kind: 'chat',
      modelUsed: params.res.modelUsed,
      chars: params.res.systemPromptUsed.length,
      shed: params.res.promptShed ?? [],
      systemPrompt: params.res.systemPromptUsed,
    })
  }
  recordDebugEvent({
    kind: 'chat_turn',
    at,
    turnId: params.turnId,
    userPreview: params.userText.slice(0, 60),
    recallIntent: params.recall.recallIntent ?? null,
    coreMemoryIds: params.recall.core.map((m) => m.id),
    recalledMemoryIds: params.recall.recalled.map((m) => m.id),
    wovenCount: params.recall.wovenHints?.length ?? 0,
    hasQueryVector: Boolean(params.recall.queryVector?.length),
    ranTools: params.exec?.ranTools ?? [],
    usedExecutiveLlm: Boolean(params.exec?.usedExecutiveLlm),
    modelUsed: params.res?.modelUsed,
    fellBackFrom: params.res?.fellBackFrom,
    promptChars: params.res?.systemPromptUsed?.length,
    promptShed: params.res?.promptShed,
    mentionedIds: params.mentionedIds,
    ingestSummary: params.ingestSummary ?? null,
    latencyMs: params.latencyMs,
    ...(params.error ? { error: params.error } : {}),
  })
}

export function recordProactiveTurnDebug(params: {
  turnId: string
  firedAtomIds: string[]
  pressure: number
  topicSeed: string
  modelUsed?: string
  systemPromptUsed?: string
  promptShed?: string[]
  mentionedIds?: string[]
  latencyMs: number
  error?: string
}): void {
  const at = Date.now()
  if (params.systemPromptUsed) {
    recordPromptSnapshot({
      at,
      turnId: params.turnId,
      kind: 'proactive',
      modelUsed: params.modelUsed,
      chars: params.systemPromptUsed.length,
      shed: params.promptShed ?? [],
      systemPrompt: params.systemPromptUsed,
    })
  }
  recordDebugEvent({
    kind: 'proactive_turn',
    at,
    turnId: params.turnId,
    firedAtomIds: params.firedAtomIds,
    pressure: params.pressure,
    topicSeed: params.topicSeed.slice(0, 140),
    modelUsed: params.modelUsed,
    promptChars: params.systemPromptUsed?.length,
    promptShed: params.promptShed,
    mentionedIds: params.mentionedIds,
    latencyMs: params.latencyMs,
    ...(params.error ? { error: params.error } : {}),
  })
}

export function buildBackupDebugEnvelope(state: PetAppState, nowMs = Date.now()): BackupDebugEnvelope {
  const cap = (globalThis as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  const platform = cap?.isNativePlatform?.() ? 'capacitor-native' : 'web'
  const byId = new Map(state.memories.map((m) => [m.id, m]))
  let crossSubjectLinkBugs = 0
  let ownerMemories = 0
  let petMemories = 0
  let pinnedCoreMemories = 0
  let vectorizedMemories = 0
  let staleMemoriesCount = 0
  let supersededMemoriesCount = 0

  for (const m of state.memories) {
    const subj = getMemorySubject(m)
    if (subj === 'pet') petMemories++
    else ownerMemories++
    if (m.tier === 'core' || m.source === 'manual') pinnedCoreMemories++
    if (Array.isArray(m.embedding) && m.embedding.length > 0) vectorizedMemories++
    if (m.supersededById) supersededMemoriesCount++
    else if (isStaleEpisode(m, nowMs)) staleMemoriesCount++
    for (const l of m.links ?? []) {
      const target = byId.get(l.targetId)
      if (target && getMemorySubject(target) !== subj) crossSubjectLinkBugs++
    }
  }

  let timezone = 'UTC'
  let exportedAtLocal = new Date(nowMs).toISOString()
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    exportedAtLocal = new Date(nowMs).toLocaleString('zh-TW', { timeZone: timezone })
  } catch {
    // ignore Intl errors
  }

  const dailyApiUsage = loadDailyUsage()
  const trace = loadDebugTrace()
  return {
    meta: {
      exportedAt: new Date(nowMs).toISOString(),
      exportedAtLocal,
      timezone,
      appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0',
      gitCommit: typeof __APP_GIT_COMMIT__ !== 'undefined' ? __APP_GIT_COMMIT__ : 'dev',
      buildTime: typeof __APP_BUILD_TIME__ !== 'undefined' ? __APP_BUILD_TIME__ : '',
      memoryRuleVersion: state.memoryRuleVersion ?? 0,
      latestMemoryRuleVersion: CURRENT_MEMORY_RULE_VERSION,
      platform,
      hasGeminiKey: state.settings.geminiApiKey.trim().length > 0,
      hasCompatKey: state.settings.compatApiKey.trim().length > 0,
    },
    health: {
      turnsTotal: state.turns.length,
      proactiveTurns: state.turns.filter((t) => t.isProactive).length,
      errorTurns: state.turns.filter((t) => t.isError).length,
      likedTurns: state.turns.filter((t) => t.liked).length,
      needsFixTurns: state.turns.filter((t) => t.needsFix).length,
      memoriesTotal: state.memories.length,
      ownerMemories,
      petMemories,
      pinnedCoreMemories,
      vectorizedMemories,
      missingVectorMemories: state.memories.length - vectorizedMemories,
      staleMemoriesCount,
      supersededMemoriesCount,
      crossSubjectLinkBugs,
      diaryTotal: state.diary.length,
      diaryFallbackCount: state.diary.filter(isFallbackDiaryEntry).length,
      sleepSessions: state.sleep.sessions.length,
      openWishes: state.wishlist.filter((w) => !w.done).length,
      dailyApiUsage,
      backgroundLlmHealth: computeBackgroundModelStats(dailyApiUsage),
    },
    events: trace.events,
    recentPrompts: trace.recentPrompts,
  }
}
