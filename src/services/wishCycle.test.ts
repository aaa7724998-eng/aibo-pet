import { describe, expect, it } from 'vitest'
import type { MemoryNote, WishItem } from '../types/pet'
import { computePetInnerDesire } from './petDesireEngine'
import { evaluateProactiveEmergence } from './resonanceField'
import { createInitialPetState } from './storage'
import {
  getWishRefractoryMs,
  isWishInBackoff,
  MAX_OPEN_AIBO_WISHES,
  maybeSproutOrganicWish,
  MIN_ORGANIC_SPROUT_GAP_MS,
  recordProactiveWishMentions,
} from './wishCycle'

const NOW = new Date('2026-12-16T15:00:00').getTime()
const HOUR = 3_600_000
const DAY = 86_400_000

describe('wishCycle: exponential proactive backoff and organic wish sprouting', () => {
  it('steps refractory periods across 48h -> 5d -> 10d and records proactive mentions', () => {
    expect(getWishRefractoryMs(1)).toBe(48 * HOUR)
    expect(getWishRefractoryMs(2)).toBe(5 * DAY)
    expect(getWishRefractoryMs(3)).toBe(10 * DAY)
    expect(getWishRefractoryMs(5)).toBe(10 * DAY)

    const baseWish: WishItem = {
      id: 'w1',
      text: '找個晴天跟你去河堤散步',
      owner: 'aibo',
      done: false,
      createdAt: NOW - 20 * DAY,
    }

    // Never mentioned yet -> eligible
    expect(isWishInBackoff(baseWish, undefined, NOW)).toBe(false)

    // 1st mention -> 48h cooldown
    const afterFirst = recordProactiveWishMentions([baseWish], ['wish:w1'], NOW - 30 * HOUR)
    expect(afterFirst[0].proactiveMentionCount).toBe(1)
    expect(isWishInBackoff(afterFirst[0], undefined, NOW)).toBe(true)
    expect(isWishInBackoff(afterFirst[0], undefined, NOW + 20 * HOUR)).toBe(false)

    // 2nd mention via linked desire atom -> 5-day cooldown
    const afterSecond = recordProactiveWishMentions(
      afterFirst,
      ['desire:wish_urge_w1'],
      NOW - 3 * DAY
    )
    expect(afterSecond[0].proactiveMentionCount).toBe(2)
    expect(isWishInBackoff(afterSecond[0], undefined, NOW)).toBe(true)
    expect(isWishInBackoff(afterSecond[0], undefined, NOW + 3 * DAY)).toBe(false)

    // 3rd mention -> 10-day cooldown
    const afterThird = recordProactiveWishMentions(afterSecond, ['wish:w1'], NOW - 7 * DAY)
    expect(afterThird[0].proactiveMentionCount).toBe(3)
    expect(isWishInBackoff(afterThird[0], undefined, NOW)).toBe(true)
    expect(isWishInBackoff(afterThird[0], undefined, NOW + 4 * DAY)).toBe(false)
  })

  it('keeps cooling-down wishes suppressed in ResonanceField and petDesireEngine', () => {
    const state = createInitialPetState(NOW - 10 * DAY)
    const wish: WishItem = {
      id: 'w-walk',
      text: '找個天氣好的下午去海邊散步',
      owner: 'aibo',
      done: false,
      createdAt: NOW - 8 * DAY,
      proactiveMentionCount: 2,
      lastProactiveMentionAt: NOW - 3 * DAY, // inside 5-day backoff!
    }
    state.wishlist = [wish]
    state.memories = [
      {
        id: 'm-goal',
        subject: 'pet',
        kind: 'profile',
        category: 'goal',
        text: '一直很想試試看自己做草莓蛋糕',
        source: 'auto',
        createdAt: NOW - 2 * DAY,
      },
    ]

    const em = evaluateProactiveEmergence({ state, nowMs: NOW, force: true })
    const wishAtom = em.topAtoms.find((h) => h.atom.id === 'wish:w-walk')
    if (wishAtom) {
      expect(wishAtom.atom.inRefractory).toBe(true)
    }

    const desire = computePetInnerDesire(state, NOW)
    expect(desire.activityUrge.origin).not.toBe('wish')
  })

  it('sprouts organic wishes from pet goals while ignoring owner memories, duplicates, and cooldown caps', () => {
    const state = createInitialPetState(NOW - 10 * DAY)
    state.wishlist = [
      {
        id: 'w-done',
        text: '好想跟你一起看深夜電影',
        owner: 'aibo',
        done: true,
        createdAt: NOW - 6 * DAY,
        completedAt: NOW - 5 * DAY,
      },
    ]
    const ownerGoal: MemoryNote = {
      id: 'm-owner',
      subject: 'owner',
      kind: 'profile',
      category: 'goal',
      text: '今年想要去日本北海道滑雪',
      source: 'manual',
      tier: 'core',
      salience: 0.95,
      createdAt: NOW - DAY,
    }
    const duplicatePetGoal: MemoryNote = {
      id: 'm-pet-dup',
      subject: 'pet',
      kind: 'profile',
      category: 'goal',
      text: '好想跟你一起看深夜電影喔',
      source: 'auto',
      salience: 0.9,
      createdAt: NOW - HOUR,
    }
    const freshPetGoal: MemoryNote = {
      id: 'm-pet-fresh',
      subject: 'pet',
      kind: 'profile',
      category: 'goal',
      text: '想跟你一起去頂樓看夜晚的雲',
      source: 'auto',
      salience: 0.82,
      reinforcements: 2,
      createdAt: NOW - 2 * HOUR,
    }
    state.memories = [ownerGoal, duplicatePetGoal, freshPetGoal]

    const sprouted = maybeSproutOrganicWish(state, { nowMs: NOW })
    expect(sprouted).not.toBeNull()
    expect(sprouted?.source).toBe('pet_memory')
    expect(sprouted?.wish).toMatchObject({
      text: '想跟你一起去頂樓看夜晚的雲',
      owner: 'aibo',
      done: false,
      origin: 'organic',
    })

    // 3-day auto-sprout gap blocks immediate second auto sprout
    state.wishlist = [sprouted!.wish, ...state.wishlist]
    expect(maybeSproutOrganicWish(state, { nowMs: NOW + DAY })).toBeNull()

    // Force sprout after 3-day gap blocked only once MAX_OPEN_AIBO_WISHES (5) is reached
    const seededAfterGap = maybeSproutOrganicWish(state, {
      nowMs: NOW + MIN_ORGANIC_SPROUT_GAP_MS + 1000,
    })
    expect(seededAfterGap?.wish.origin).toBe('organic')

    state.wishlist = Array.from({ length: MAX_OPEN_AIBO_WISHES }, (_, idx) => ({
      id: `w-cap-${idx}`,
      text: `開放心願第 ${idx} 個項目`,
      owner: 'aibo' as const,
      done: false,
      createdAt: NOW - idx * 1000,
    }))
    expect(maybeSproutOrganicWish(state, { nowMs: NOW + 10 * DAY, force: true })).toBeNull()
  })
})
