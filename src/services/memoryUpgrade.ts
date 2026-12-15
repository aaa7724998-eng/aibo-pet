import type { ChatArchiveDigest, ChatTurn, MemoryNote, PetAppState } from '../types/pet'
import { recordDebugEvent } from './debugTrace'
import {
  META_UPDATE_CHATTER_RE,
  TYPO_CORRECTION_RE,
  UNPUNCTUATED_QUESTION_RE,
} from './mathMemorySalience'
import { rebuildMemoriesFromTurnsMath } from './mathMemoryEngine'
import { runLocalGraphConsolidation } from './memoryConsolidation'
import { sanitizeOwnerName } from './memoryObserver'
import { getMemorySubject } from './memoryPerspective'
import { rebuildPetMemoriesFromTurnsMath } from './petSelfEngine'
import { CURRENT_MEMORY_RULE_VERSION } from './storage/defaults'

const EXPLICIT_MD_DATE_RE = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/
const UPGRADE_IDENTITY_ROLE_RE =
  /消防隊|替代役|服役|當兵|分隊|備勤|工程師|學生|護理師|醫生|老師|設計師|業務|廚師/
const UPGRADE_REMINDER_HABIT_RE = /以後.*(?:記得|告訴我|提醒我)|不想[再在]?偏頭痛/

const ASSISTANT_ADDRESS_RE_1 =
  /(?:早安|午安|晚安|嗨|嘿|欸|誒|你是|你不是|加油|拜拜|掰掰|哈囉)[啊呀啦喔哦,，\s]*([A-Za-z][A-Za-z0-9_-]{1,14})(?:[\s，,。！!？?嘛喔啊啦呀~～]|$)/g
const ASSISTANT_ADDRESS_RE_2 =
  /(?:^|[\s，,。！!？?])([A-Za-z][A-Za-z0-9_-]{1,14})[\s，,]*(?:早安|午安|晚安|你|妳|今天|明天|放假|加油|上班|辛苦|別|記得)/g

const NON_NAME_ENGLISH_TOKENS = new Set([
  'aibo',
  'ok',
  'okay',
  'hi',
  'hey',
  'ai',
  'app',
  'bug',
  'apk',
  'pwa',
  'llm',
  'api',
  'json',
  'idb',
  'live2d',
  'ui',
  'ux',
  'ios',
  'tts',
])

function recoverOwnerNameFromHistory(
  allTurns: ChatTurn[],
  chatArchives: ChatArchiveDigest[]
): string {
  const candidates = new Map<string, { display: string; count: number }>()
  const addCandidate = (rawToken: string) => {
    const clean = sanitizeOwnerName(rawToken)
    if (!clean) return
    const key = clean.toLowerCase()
    if (NON_NAME_ENGLISH_TOKENS.has(key)) return
    const existing = candidates.get(key)
    if (existing) {
      existing.count++
    } else {
      candidates.set(key, { display: clean, count: 1 })
    }
  }

  for (const t of allTurns) {
    if (t.role !== 'assistant' || t.isPending) continue
    const text = t.bubbles.join(' ')
    if (!text) continue
    ASSISTANT_ADDRESS_RE_1.lastIndex = 0
    for (const m of text.matchAll(ASSISTANT_ADDRESS_RE_1)) {
      if (m[1]) addCandidate(m[1])
    }
    ASSISTANT_ADDRESS_RE_2.lastIndex = 0
    for (const m of text.matchAll(ASSISTANT_ADDRESS_RE_2)) {
      if (m[1]) addCandidate(m[1])
    }
  }

  const archiveTopicKeys = new Set<string>()
  for (const arch of chatArchives) {
    for (const topic of arch.topics ?? []) {
      archiveTopicKeys.add(topic.trim().toLowerCase())
    }
  }

  let bestName = ''
  let bestScore = 0
  for (const [key, { display, count }] of candidates.entries()) {
    const inArchiveTopics = archiveTopicKeys.has(key)
    if (count < 2 && !(count >= 1 && inArchiveTopics)) continue
    const score = count + (inArchiveTopics ? 3 : 0)
    if (score > bestScore) {
      bestScore = score
      bestName = display
    }
  }
  return bestName
}

export interface MemoryRuleUpgradeResult {
  memories: MemoryNote[]
  detectedOwnerName?: string
  addedCount: number
  reinforcedCount: number
  upgradedCount: number
  didUpgrade: boolean
}

/**
 * Automatic one-time background memory rule upgrade (0 LLM/embedding API calls).
 * Runs when an older `memoryRuleVersion` state is hydrated or imported from backup,
 * preserving manual/core memories and upgrading legacy auto-classification safely.
 */
export function upgradeMemoriesForRuleVersion(params: {
  state: PetAppState
  allTurns: ChatTurn[]
  nowMs?: number
}): MemoryRuleUpgradeResult {
  const { state, allTurns, nowMs = Date.now() } = params
  const fromRuleVersion = state.memoryRuleVersion ?? 0
  if (fromRuleVersion >= CURRENT_MEMORY_RULE_VERSION) {
    return {
      memories: state.memories,
      addedCount: 0,
      reinforcedCount: 0,
      upgradedCount: 0,
      didUpgrade: false,
    }
  }

  let workingMemories = state.memories
  const rawOwnerName = state.pet.ownerName.trim()
  const sanitizedCurrentOwner = sanitizeOwnerName(rawOwnerName)
  const isCorruptedOwnerName = rawOwnerName.length > 0 && !sanitizedCurrentOwner
  const baselineOwnerName = sanitizedCurrentOwner ?? ''

  let detectedOwnerName: string | undefined
  let addedCount = 0
  let reinforcedCount = 0

  if (allTurns.length > 0) {
    const ownerRes = rebuildMemoriesFromTurnsMath({
      turns: allTurns,
      existingMemories: workingMemories,
      currentOwnerName: baselineOwnerName,
    })
    workingMemories = ownerRes.memories
    addedCount += ownerRes.addedCount
    reinforcedCount += ownerRes.reinforcedCount
    if (ownerRes.detectedOwnerName) detectedOwnerName = ownerRes.detectedOwnerName

    const petRes = rebuildPetMemoriesFromTurnsMath({
      turns: allTurns,
      existingMemories: workingMemories,
      wishlist: state.wishlist,
    })
    workingMemories = petRes.memories
    addedCount += petRes.addedCount
    reinforcedCount += petRes.reinforcedCount
  }

  if (isCorruptedOwnerName && !detectedOwnerName) {
    detectedOwnerName = recoverOwnerNameFromHistory(allTurns, state.chatArchives ?? [])
  }

  let upgradedCount = 0
  const postUpgraded: MemoryNote[] = []
  for (const m of workingMemories) {
    const isProtected =
      Boolean(m.supersededById) ||
      m.source === 'manual' ||
      m.tier === 'core' ||
      getMemorySubject(m) !== 'owner'
    if (isProtected) {
      postUpgraded.push(m)
      continue
    }
    const trimmed = m.text.trim()
    if (
      TYPO_CORRECTION_RE.test(trimmed) ||
      UNPUNCTUATED_QUESTION_RE.test(trimmed) ||
      META_UPDATE_CHATTER_RE.test(trimmed)
    ) {
      upgradedCount++
      continue
    }
    const hasExplicitDate = EXPLICIT_MD_DATE_RE.test(m.text)
    if (hasExplicitDate) {
      if (m.kind !== 'episode') {
        upgradedCount++
        postUpgraded.push({ ...m, kind: 'episode' as const })
      } else {
        postUpgraded.push(m)
      }
      continue
    }
    if (UPGRADE_IDENTITY_ROLE_RE.test(m.text)) {
      if (m.kind !== 'profile' || m.category !== 'identity') {
        upgradedCount++
        postUpgraded.push({ ...m, kind: 'profile' as const, category: 'identity' as const })
      } else {
        postUpgraded.push(m)
      }
      continue
    }
    if (UPGRADE_REMINDER_HABIT_RE.test(m.text)) {
      if (m.kind !== 'profile' || m.category !== 'habit') {
        upgradedCount++
        postUpgraded.push({ ...m, kind: 'profile' as const, category: 'habit' as const })
      } else {
        postUpgraded.push(m)
      }
      continue
    }
    postUpgraded.push(m)
  }

  const consolidated = runLocalGraphConsolidation(postUpgraded, nowMs)

  recordDebugEvent({
    kind: 'memory_migration',
    at: nowMs,
    trigger: 'auto_upgrade',
    fromRuleVersion,
    toRuleVersion: CURRENT_MEMORY_RULE_VERSION,
    addedCount,
    reinforcedCount,
    upgradedCount,
    totalAfter: consolidated.memories.length,
  })

  return {
    memories: consolidated.memories,
    detectedOwnerName,
    addedCount,
    reinforcedCount,
    upgradedCount,
    didUpgrade: true,
  }
}
