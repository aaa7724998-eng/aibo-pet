import type { MemoryNote, MemorySubject } from '../types/pet'
import { isStaleEpisode } from './hippocampus'
import { inferMemoryCategory } from './memoryObserver'
import { getMemorySubject } from './memoryPerspective'

export const CORE_PERSONA_SOFT_CAP = 6

const CORE_PROMOTION_CATEGORIES = new Set(['identity', 'preference', 'dislike'])

/**
 * Checks whether an archival profile memory has accumulated enough consistency/stability
 * (`reinforcements >= 2`, `stabilityDays >= 21`, or high-salience identity) to suggest pinning
 * into the active core persona without silently overriding user pins.
 */
export function isCorePromotionCandidate(memory: MemoryNote, nowMs = Date.now()): boolean {
  if (memory.tier === 'core' || memory.source === 'manual' || memory.supersededById) {
    return false
  }
  if (memory.kind === 'episode' || isStaleEpisode(memory, nowMs)) {
    return false
  }
  const cat = memory.category ?? inferMemoryCategory(memory.text)
  if (!CORE_PROMOTION_CATEGORIES.has(cat)) {
    return false
  }
  if ((memory.reinforcements ?? 1) >= 2) return true
  if ((memory.stabilityDays ?? 0) >= 21) return true
  if (cat === 'identity' && (memory.salience ?? 0) >= 0.72) return true
  return false
}

/**
 * Selects up to `limit` stable profile candidates for one-tap core pinning, strictly isolated per
 * subject block (`'owner'` vs `'pet'`) and respecting `CORE_PERSONA_SOFT_CAP = 6`.
 */
export function selectCorePromotionCandidates(
  memories: MemoryNote[],
  subject: MemorySubject,
  limit = 3,
  nowMs = Date.now()
): MemoryNote[] {
  if (limit <= 0 || memories.length === 0) return []
  const scoped = memories.filter((m) => getMemorySubject(m) === subject)
  const existingCoreCount = scoped.filter(
    (m) => !m.supersededById && (m.tier === 'core' || m.source === 'manual')
  ).length
  const remainingSlots = Math.min(limit, CORE_PERSONA_SOFT_CAP - existingCoreCount)
  if (remainingSlots <= 0) return []

  return scoped
    .filter((m) => isCorePromotionCandidate(m, nowMs))
    .sort(
      (a, b) =>
        (b.reinforcements ?? 1) - (a.reinforcements ?? 1) ||
        (b.stabilityDays ?? 0) - (a.stabilityDays ?? 0) ||
        (b.salience ?? 0) - (a.salience ?? 0) ||
        b.createdAt - a.createdAt
    )
    .slice(0, remainingSlots)
}
