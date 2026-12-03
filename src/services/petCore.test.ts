import { describe, expect, it } from 'vitest'
import { buildConversationHistory, buildGeminiPayload } from './aiClient'
import { getBondProgressPct, getBondStage, getSnackReaction, pickPetReaction } from './bondStages'
import { isDuplicateMemory } from './memoryObserver'
import { buildPetSystemPrompt } from './promptBuilder'
import { inferExpressionFromReply, parsePetReply } from './replyParser'
import { createInitialPetState } from './storage'

describe('bondStages', () => {
  it('progresses cleanly across all 4 bonding stages', () => {
    expect(getBondStage(0).id).toBe('shy')
    expect(getBondStage(24).id).toBe('shy')
    expect(getBondStage(25).id).toBe('warming')
    expect(getBondStage(65).id).toBe('cozy')
    expect(getBondStage(120).id).toBe('bonded')
    expect(getBondProgressPct(120)).toBe(100)
  })

  it('gives stage-appropriate tactile reactions (shy at Lv.1, affectionate at Lv.4)', () => {
    const shyTap = pickPetReaction(0, 0)
    const bondedTap = pickPetReaction(130, 0)
    expect(shyTap.text).toContain('嚇我一跳')
    expect(bondedTap.text).toContain('靠著你')
    expect(getSnackReaction(0, 'cookie').text).toContain('謝謝')
  })
})

describe('promptBuilder (minimal & few-shot driven)', () => {
  it('produces a compact, natural prompt with zero [OS] tags or numerical trait sliders', () => {
    const initial = createInitialPetState(new Date('2026-12-03T14:30:00').getTime())
    const prompt = buildPetSystemPrompt({
      pet: initial.pet,
      memories: [],
      now: new Date('2026-12-03T14:30:00'),
    })

    expect(prompt).toContain('剛來到你身邊')
    expect(prompt).toContain('|||')
    expect(prompt).not.toContain('[OS]')
    expect(prompt).not.toContain('/100')
    expect(prompt).not.toContain('大肥魚')
    expect(prompt.length).toBeLessThan(700)
  })

  it('swaps few-shot voice examples as bond deepens', () => {
    const base = createInitialPetState()
    const shyPrompt = buildPetSystemPrompt({ pet: { ...base.pet, bond: 0 }, memories: [] })
    const cozyPrompt = buildPetSystemPrompt({ pet: { ...base.pet, bond: 80 }, memories: [] })

    expect(shyPrompt).toContain('嗯？……哈囉。')
    expect(cozyPrompt).toContain('才沒在等你')
    expect(shyPrompt).not.toContain('才沒在等你')
  })
})

describe('replyParser', () => {
  it('splits multi-bubble ||| replies and strips accidental markdown or [OS] tags', () => {
    const bubbles = parsePetReply('[OS] 內心戲 [/OS]\n**蛤**，怎麼又加班 ||| 那你有吃飯沒')
    expect(bubbles).toEqual(['蛤，怎麼又加班', '那你有吃飯沒'])
  })

  it('caps overflow bubbles cleanly at 3', () => {
    const bubbles = parsePetReply('一句 ||| 兩句 ||| 三句 ||| 四句')
    expect(bubbles).toHaveLength(3)
    expect(bubbles[2]).toContain('四句')
  })

  it('infers Live2D expressions without needing function calling', () => {
    expect(inferExpressionFromReply('才沒在等你，就剛好醒著')).toBe('6i gi a ri')
    expect(inferExpressionFromReply('辛苦了，躺著休息吧')).toBe('5QAQ')
    expect(inferExpressionFromReply('蛤，真的假的！')).toBe('4OAO')
  })
})

describe('Gemini & Gemma payload compatibility', () => {
  it('uses systemInstruction for Gemini 2.5 Flash and inline system turn for Gemma 4', () => {
    const history = buildConversationHistory([
      { id: '1', role: 'user', bubbles: ['哈囉'], createdAt: 1 },
      { id: '2', role: 'assistant', bubbles: ['嗯？', '哈囉'], createdAt: 2 },
      { id: '3', role: 'user', bubbles: ['你在幹嘛'], createdAt: 3 },
    ])

    expect(history[1].text).toBe('嗯？ ||| 哈囉')

    const geminiBody = buildGeminiPayload({
      model: 'gemini-2.5-flash',
      systemPrompt: '你是 Aibo',
      history,
      temperature: 0.85,
      maxOutputTokens: 260,
    })
    expect(geminiBody.systemInstruction).toBeDefined()
    expect(geminiBody.tools).toBeUndefined()

    const gemmaBody = buildGeminiPayload({
      model: 'gemma-4-26b-a4b-it',
      systemPrompt: '你是 Aibo',
      history,
      temperature: 0.85,
      maxOutputTokens: 260,
    })
    expect(gemmaBody.systemInstruction).toBeUndefined()
    const contents = gemmaBody.contents as Array<{ role: string; parts: Array<{ text: string }> }>
    expect(contents[0].role).toBe('user')
    expect(contents[0].parts[0].text).toContain('你是 Aibo')
    expect(contents[1].role).toBe('model')
  })
})

describe('memoryObserver deduplication', () => {
  it('detects exact and substring duplicate memories cleanly', () => {
    const existing = [
      { id: 'm1', text: '喜歡喝無糖拿鐵', createdAt: 1, source: 'auto' as const },
    ]
    expect(isDuplicateMemory('喜歡喝無糖拿鐵', existing)).toBe(true)
    expect(isDuplicateMemory('喝無糖拿鐵', existing)).toBe(true)
    expect(isDuplicateMemory('最近在養一隻貓', existing)).toBe(false)
  })
})
