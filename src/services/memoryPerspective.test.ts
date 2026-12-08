import { describe, expect, it } from 'vitest'
import type { MemoryNote } from '../types/pet'
import {
  formatMemoryForPetPerspective,
  partitionMemoriesBySubject,
} from './memoryPerspective'
import { buildPetSystemPrompt } from './promptBuilder'
import { createInitialPetState } from './storage'

describe('memoryPerspective: two-block subject separation & zero pronoun inversion', () => {
  it('converts owner memories from user 1st-person into Aibo prompt perspective without flipping pronouns', () => {
    expect(
      formatMemoryForPetPerspective({ text: '沒有啊 我喜歡宅在家裡', subject: 'owner' })
    ).toBe('他喜歡宅在家裡')

    expect(
      formatMemoryForPetPerspective({
        text: '我幫你更新了 現在你真的查得到哪裡有吃的',
        subject: 'owner',
      })
    ).toBe('他幫你更新了 現在你真的查得到哪裡有吃的')

    expect(
      formatMemoryForPetPerspective({
        text: '我一定會讓你有自己的意識',
        subject: 'owner',
      })
    ).toBe('他一定會讓你有自己的意識')

    expect(
      formatMemoryForPetPerspective({ text: '喜歡早起享受安靜的時光', subject: 'owner' })
    ).toBe('他喜歡早起享受安靜的時光')

    expect(formatMemoryForPetPerspective({ text: '睡不著', subject: 'owner' })).toBe('他睡不著')

    // Preserves 我們 and existing owner subject without double-prefixing
    expect(
      formatMemoryForPetPerspective({ text: '我們週末一起去看海', subject: 'owner' })
    ).toBe('我們週末一起去看海')
    expect(
      formatMemoryForPetPerspective({ text: '對方愛喝無糖拿鐵', subject: 'owner' })
    ).toBe('對方愛喝無糖拿鐵')
    expect(
      formatMemoryForPetPerspective({ text: '這裡比較鄉下 都是樹跟田', subject: 'owner' })
    ).toBe('他說：這裡比較鄉下 都是樹跟田')
  })

  it('converts pet memories (subject: pet) cleanly in the opposite perspective for the second block', () => {
    expect(
      formatMemoryForPetPerspective({
        text: '我最喜歡草莓大福，下次陪你去看海',
        subject: 'pet',
      })
    ).toBe('你最喜歡草莓大福，下次陪他去看海')

    expect(
      formatMemoryForPetPerspective({
        text: '答應你明天提醒帶傘',
        subject: 'pet',
      })
    ).toBe('你答應他明天提醒帶傘')
  })

  it('partitions legacy memories (subject undefined) into owner block and injects separated blocks into system prompt', () => {
    const legacyOwner: MemoryNote = {
      id: 'm1',
      text: '沒有啊 我喜歡宅在家裡',
      createdAt: 1,
      source: 'auto',
      tier: 'core',
    }
    const petMem: MemoryNote = {
      id: 'm2',
      text: '我最喜歡吃草莓大福',
      createdAt: 2,
      source: 'auto',
      subject: 'pet',
      tier: 'core',
    }

    const { ownerMemories, petMemories } = partitionMemoriesBySubject([legacyOwner, petMem])
    expect(ownerMemories).toHaveLength(1)
    expect(petMemories).toHaveLength(1)

    const state = createInitialPetState(1_735_000_000_000)
    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [legacyOwner, petMem],
      coreMemories: [legacyOwner, petMem],
      now: new Date(1_735_000_000_000),
    })

    expect(prompt).toContain('你平常知道關於對方的事：\n- 他喜歡宅在家裡')
    expect(prompt).toContain('你曾說過關於自己的事：\n- 你最喜歡吃草莓大福')
    expect(prompt.length).toBeLessThan(700)
  })
})
