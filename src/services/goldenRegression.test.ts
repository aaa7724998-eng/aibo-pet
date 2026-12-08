import { describe, expect, it } from 'vitest'
import { extractEntitiesLocal, integrateMemoryIntoGraph } from './associativeMemory'
import { selectMemoriesForTurn } from './hippocampus'
import { runLocalGraphConsolidation } from './memoryConsolidation'
import { buildPetSystemPrompt } from './promptBuilder'
import { evaluateProactiveEmergence } from './resonanceField'
import { createInitialPetState } from './storage'
import { routeToolsForTurn } from './tools/semanticRouter'
import type { ChatTurn, MemoryNote } from '../types/pet'

describe('Golden Regression Suite (De-identified Production Failure Patterns)', () => {
  it('isolates opposite owner vs pet chocolate tastes and heals legacy cross-subject links/supersedes', () => {
    const baseTime = new Date('2026-12-08T14:00:00').getTime()
    const ownerMem: MemoryNote = {
      id: 'mem-owner-choc',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '喜歡黑巧克力',
      source: 'auto',
      tier: 'core',
      createdAt: baseTime - 3600_000,
    }
    const petMem: MemoryNote = {
      id: 'mem-pet-choc',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '比較喜歡甜一點的白巧克力',
      source: 'auto',
      tier: 'archival',
      createdAt: baseTime,
    }

    const integrated = integrateMemoryIntoGraph({ newMemory: petMem, existing: [ownerMem] })
    expect(integrated.find((m) => m.id === ownerMem.id)?.links ?? []).toHaveLength(0)
    expect(integrated.find((m) => m.id === petMem.id)?.links ?? []).toHaveLength(0)

    const corrupted: MemoryNote[] = [
      {
        ...ownerMem,
        supersededById: petMem.id,
        links: [{ targetId: petMem.id, relation: 'supersedes', weight: 0.9 }],
      },
      {
        ...petMem,
        links: [{ targetId: ownerMem.id, relation: 'related', weight: 0.8 }],
      },
    ]
    const consolidated = runLocalGraphConsolidation(corrupted, baseTime)
    const healedOwner = consolidated.memories.find((m) => m.id === ownerMem.id)!
    const healedPet = consolidated.memories.find((m) => m.id === petMem.id)!
    expect(healedOwner.supersededById).toBeUndefined()
    expect(healedOwner.links ?? []).toHaveLength(0)
    expect(healedPet.links ?? []).toHaveLength(0)
  })

  it('extracts clean Taiwanese entities without pronoun/particle/filler noise fragments', () => {
    const ents = extractEntitiesLocal('我最喜歡黑巧克力不甜我喝手沖咖啡點久耶')
    const joined = ents.join(' ')
    expect(ents).not.toContain('我最')
    expect(ents).not.toContain('點久耶')
    expect(ents.some((e) => e.includes('巧克力不甜我'))).toBe(false)
    expect(joined).toMatch(/黑巧克力|巧克力|手沖咖啡/)
  })

  it('keeps casual Taiwanese weather remarks out of get_weather_detail while honoring real queries', () => {
    const casual = routeToolsForTurn({ userText: '這天氣要冷不冷要熱不熱' })
    expect(casual).toHaveLength(0)

    const explicit = routeToolsForTurn({ userText: '明天台北會下雨嗎' })
    expect(explicit.some((c) => c.tool.id === 'get_weather_detail')).toBe(true)
  })

  it('keeps heavy prompt <= 960 chars, avoids negative meta-instructions, and retains food desires + subconsciousNote', () => {
    const baseMs = new Date('2026-12-08T18:30:00').getTime()
    const state = createInitialPetState(baseMs)
    const ownerMemories: MemoryNote[] = Array.from({ length: 8 }, (_, idx) => ({
      id: `om-${idx}`,
      subject: 'owner',
      category: 'preference',
      text: `平時加班後常在巷口買無糖熱美式與起司貝果第${idx}號紀錄`.repeat(2),
      source: 'manual',
      tier: 'core',
      createdAt: baseMs - idx * 1000,
    }))
    const petMemories: MemoryNote[] = Array.from({ length: 4 }, (_, idx) => ({
      id: `pm-${idx}`,
      subject: 'pet',
      category: 'preference',
      text: `偶爾會偷偷想吃草莓泡芙或布丁第${idx}號記憶`.repeat(2),
      source: 'auto',
      tier: 'core',
      createdAt: baseMs - idx * 1000,
    }))
    const extraContext = '（想吃東西：你心裡有個具體想吃的東西（比如草莓泡芙或布丁），自然順口講出來就好。）'
    const subconsciousNote = '（順手幫他記了喝水 350ml，順口輕聲提一下就好。）'

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [...ownerMemories, ...petMemories],
      extraContext,
      subconsciousNote,
      wovenMemoryHints: ['前陣子剛說起最近睡得不太好。'],
      now: new Date(baseMs),
    })

    expect(prompt.length).toBeLessThanOrEqual(960)
    expect(prompt).toContain('草莓泡芙')
    expect(prompt).toContain('350ml')
    for (const banned of ['別說都好', '別只說發呆', '別硬背', '別像報告', '別只說隨便']) {
      expect(prompt).not.toContain(banned)
    }
  })

  it('produces single-topic proactive emergence and suppresses daytime sunset wishes late at night', () => {
    const nightMs = new Date('2026-12-08T23:30:00').getTime()
    const state = createInitialPetState(nightMs)
    state.pet.bond = 65
    state.wishlist = [
      { id: 'w-sunset', owner: 'aibo', text: '下午去看夕陽', done: false, createdAt: nightMs - 7200_000 },
      { id: 'w-tea', owner: 'aibo', text: '晚上泡一杯熱洋甘菊茶', done: false, createdAt: nightMs - 3600_000 },
    ]
    state.turns = [
      { id: 't1', role: 'user', bubbles: ['今天加班到現在'], createdAt: nightMs - 4 * 3600_000 },
      { id: 't2', role: 'assistant', bubbles: ['辛苦了'], createdAt: nightMs - 3.9 * 3600_000 },
    ]

    const res = evaluateProactiveEmergence({ state, nowMs: nightMs, force: true })
    expect(res.topicSeed).not.toContain('而且又聯想到')
    expect(res.topicSeed).not.toContain('看夕陽')
  })

  it('applies echo cooldown to recently repeated pet memories within the last 10 assistant turns', async () => {
    const nowMs = new Date('2026-12-08T16:00:00').getTime()
    const state = createInitialPetState(nowMs)
    const petEchoMem: MemoryNote = {
      id: 'pet-echo-1',
      subject: 'pet',
      kind: 'profile',
      category: 'preference',
      text: '下雨天最喜歡窩在窗邊聽雨聲喝熱牛奶',
      source: 'auto',
      tier: 'core',
      createdAt: nowMs - 86_400_000,
    }
    const freshOwnerMem: MemoryNote = {
      id: 'owner-fresh-1',
      subject: 'owner',
      kind: 'profile',
      category: 'preference',
      text: '下班喜歡沿著河堤散步吹風',
      source: 'manual',
      tier: 'core',
      createdAt: nowMs - 86_400_000,
    }
    const recentTurns: ChatTurn[] = [
      {
        id: 'a-recent',
        role: 'assistant',
        bubbles: ['下雨天我最喜歡窩在窗邊聽雨聲喝熱牛奶了～'],
        createdAt: nowMs - 300_000,
      },
    ]

    const selection = await selectMemoriesForTurn({
      memories: [petEchoMem, freshOwnerMem],
      queryText: '今天下班想去散步',
      settings: state.settings,
      recentTurns,
      nowMs,
      coreLimit: 4,
      recalledLimit: 3,
      skipRemoteEmbedding: true,
    })

    const selectedIds = [...selection.core, ...selection.recalled].map((m) => m.id)
    expect(selectedIds).not.toContain(petEchoMem.id)
    expect(selectedIds).toContain(freshOwnerMem.id)
  })
})
