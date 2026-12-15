import type { ChatTurn, MemoryNote, PetAppState } from '../types/pet'
import { recordDebugEvent } from './debugTrace'
import { TYPO_CORRECTION_RE } from './mathMemorySalience'
import { rebuildMemoriesFromTurnsMath } from './mathMemoryEngine'
import { runLocalGraphConsolidation } from './memoryConsolidation'
import { getMemorySubject } from './memoryPerspective'
import { rebuildPetMemoriesFromTurnsMath } from './petSelfEngine'
import { CURRENT_MEMORY_RULE_VERSION } from './storage/defaults'

const EXPLICIT_MD_DATE_RE = /(?<!\d)\d{1,2}\/\d{1,2}(?!\d)/
const UPGRADE_IDENTITY_ROLE_RE =
  /消防隊|替代役|服役|當兵|分隊|備勤|工程師|學生|護理師|醫生|老師|設計師|業務|廚師/
const UPGRADE_REMINDER_HABIT_RE = /以後.*(?:記得|告訴我|提醒我)|不想[再在]?偏頭痛/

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
  let detectedOwnerName: string | undefined
  let addedCount = 0
  let reinforcedCount = 0

  if (allTurns.length > 0) {
    const ownerRes = rebuildMemoriesFromTurnsMath({
      turns: allTurns,
      existingMemories: workingMemories,
      currentOwnerName: state.pet.ownerName,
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
    if (TYPO_CORRECTION_RE.test(m.text.trim())) {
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
