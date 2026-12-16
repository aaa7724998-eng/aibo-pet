import { describe, expect, it } from 'vitest'
import type { MemoryNote } from '../types/pet'
import {
  CORE_PERSONA_SOFT_CAP,
  isCorePromotionCandidate,
  selectCorePromotionCandidates,
} from './corePersonaPromotion'

const NOW = 1_735_000_000_000

describe('corePersonaPromotion', () => {
  it('selects reinforced preference/dislike and high-salience identity while ignoring episodes/habits/pinned', () => {
    const ownerPref: MemoryNote = {
      id: 'm-pref',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '周末早上喜歡喝冰美式',
      source: 'auto',
      tier: 'archival',
      reinforcements: 2,
      createdAt: NOW - 86_400_000,
    }
    const ownerDislike: MemoryNote = {
      id: 'm-dislike',
      subject: 'owner',
      kind: 'profile',
      category: 'dislike',
      text: '完全不敢吃香菜',
      source: 'auto',
      tier: 'archival',
      stabilityDays: 30,
      createdAt: NOW - 2 * 86_400_000,
    }
    const ownerIdentity: MemoryNote = {
      id: 'm-ident',
      subject: 'owner',
      kind: 'profile',
      category: 'identity',
      text: '在消防隊當替代役備勤',
      source: 'auto',
      tier: 'archival',
      salience: 0.78,
      createdAt: NOW - 3 * 86_400_000,
    }
    const ignoredEpisode: MemoryNote = {
      id: 'm-ep',
      subject: 'owner',
      kind: 'episode',
      category: 'event',
      text: '昨天去吃牛肉麵',
      source: 'auto',
      tier: 'archival',
      reinforcements: 3,
      createdAt: NOW - 86_400_000,
    }
    const ignoredHabit: MemoryNote = {
      id: 'm-habit',
      subject: 'owner',
      kind: 'profile',
      category: 'habit',
      text: '平常十一點左右睡覺',
      source: 'auto',
      tier: 'archival',
      reinforcements: 3,
      createdAt: NOW - 86_400_000,
    }
    const alreadyCore: MemoryNote = {
      id: 'm-core',
      subject: 'owner',
      kind: 'profile',
      category: 'identity',
      text: '住台南',
      source: 'manual',
      tier: 'core',
      reinforcements: 4,
      createdAt: NOW - 86_400_000,
    }
    const supersededPref: MemoryNote = {
      id: 'm-sup',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '以前喝含糖奶茶',
      source: 'auto',
      tier: 'archival',
      reinforcements: 3,
      supersededById: 'm-pref',
      createdAt: NOW - 5 * 86_400_000,
    }
    const petPref: MemoryNote = {
      id: 'm-pet',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '我超想吃草莓大福',
      source: 'auto',
      tier: 'archival',
      reinforcements: 2,
      createdAt: NOW - 86_400_000,
    }

    expect(isCorePromotionCandidate(ignoredEpisode, NOW)).toBe(false)
    expect(isCorePromotionCandidate(ignoredHabit, NOW)).toBe(false)
    expect(isCorePromotionCandidate(alreadyCore, NOW)).toBe(false)
    expect(isCorePromotionCandidate(supersededPref, NOW)).toBe(false)

    const all = [ownerPref, ownerDislike, ownerIdentity, ignoredEpisode, ignoredHabit, alreadyCore, supersededPref, petPref]
    const ownerCands = selectCorePromotionCandidates(all, 'owner', 3, NOW)
    expect(ownerCands.map((m) => m.id)).toEqual(['m-pref', 'm-dislike', 'm-ident'])
    expect(selectCorePromotionCandidates(all, 'pet', 3, NOW).map((m) => m.id)).toEqual(['m-pet'])
  })

  it('enforces CORE_PERSONA_SOFT_CAP = 6 independently per subject', () => {
    const ownerCores: MemoryNote[] = Array.from({ length: CORE_PERSONA_SOFT_CAP }, (_, i) => ({
      id: `core-${i}`,
      subject: 'owner',
      kind: 'profile',
      category: 'identity',
      text: `核心設定_${i}`,
      source: 'manual',
      tier: 'core',
      createdAt: NOW - i * 1000,
    }))
    const ownerCandidate: MemoryNote = {
      id: 'owner-cand',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '很愛喝紅茶拿鐵',
      source: 'auto',
      tier: 'archival',
      reinforcements: 3,
      createdAt: NOW,
    }
    const petCandidate: MemoryNote = {
      id: 'pet-cand',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '超愛草莓大福',
      source: 'auto',
      tier: 'archival',
      reinforcements: 3,
      createdAt: NOW,
    }

    const pool = [...ownerCores, ownerCandidate, petCandidate]
    expect(selectCorePromotionCandidates(pool, 'owner', 3, NOW)).toEqual([])
    expect(selectCorePromotionCandidates(pool, 'pet', 3, NOW).map((m) => m.id)).toEqual(['pet-cand'])
  })
})
