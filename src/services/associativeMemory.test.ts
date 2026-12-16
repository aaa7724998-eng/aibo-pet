import { describe, expect, it } from 'vitest'
import type { DiaryEntry, MemoryNote, PostcardItem, WishItem } from '../types/pet'
import {
  countMemoryGraphLinks,
  extractEntitiesLocal,
  integrateMemoryIntoGraph,
  pickDueOpenLoop,
  runAssociativeSpread,
  upsertMemoryEdge,
} from './associativeMemory'
import { selectMemoriesForTurn } from './hippocampus'
import {
  CONSOLIDATION_COOLDOWN_MS,
  runLocalGraphConsolidation,
  runSleepConsolidation,
  shouldRunSleepConsolidation,
} from './memoryConsolidation'
import { detectLocalOpenLoopDueAt } from './memoryObserver'
import { createInitialPetState } from './storage'

const NOW = 1_735_000_000_000

function mem(id: string, text: string, extra: Partial<MemoryNote> = {}): MemoryNote {
  return {
    id,
    text,
    createdAt: NOW - 86_400_000,
    source: 'auto',
    tier: 'archival',
    kind: 'profile',
    ...extra,
  }
}

describe('associativeMemory: entities, auto-linking, 2-hop spread & memory weaving', () => {
  it('extracts meaningful Chinese & English entities while skipping filler words', () => {
    const ents = extractEntitiesLocal('最近超愛喝「珍奶」而且正在學 TypeScript')
    expect(ents).toContain('珍奶')
    expect(ents).toContain('TypeScript')
  })

  it('auto-links related, causal, and supersedes edges via integrateMemoryIntoGraph', () => {
    const m1 = mem('m1', '最近在準備面試跳槽', { entities: ['面試', '跳槽'] })
    const m2 = mem('m2', '每次加班都會隔天頭痛', { entities: ['加班', '頭痛'] })

    // Causal link
    const afterCausal = integrateMemoryIntoGraph({
      newMemory: mem('m3', '今天老闆臨時叫我加班改需求', { entities: ['加班', '需求'] }),
      existing: [m1, m2],
      causalTargetText: '每次加班都會隔天頭痛',
      nowMs: NOW,
    })
    const m3 = afterCausal.find((m) => m.id === 'm3')!
    expect(m3.links?.some((l) => l.targetId === 'm2' && l.relation === 'causal')).toBe(true)

    // Supersedes link demotes old fact
    const afterSupersede = integrateMemoryIntoGraph({
      newMemory: mem('m4', '已經拿到新公司 offer 了', { entities: ['新公司', 'offer'] }),
      existing: afterCausal,
      supersedesText: '準備面試跳槽',
      nowMs: NOW,
    })
    const oldM1 = afterSupersede.find((m) => m.id === 'm1')!
    const newM4 = afterSupersede.find((m) => m.id === 'm4')!
    expect(oldM1.supersededById).toBe('m4')
    expect(newM4.links?.some((l) => l.targetId === 'm1' && l.relation === 'supersedes')).toBe(true)
    expect(countMemoryGraphLinks(afterSupersede)).toBeGreaterThanOrEqual(2)
  })

  it('spreads activation across 2 hops (A -> B -> C) and weaves natural Taiwanese whispers', () => {
    const mA = mem('mA', '工作壓力大時特別想喝珍奶', {
      entities: ['珍奶', '工作'],
      links: [{ targetId: 'mB', relation: 'causal', weight: 0.9, note: '珍奶影響減糖' }],
    })
    const mB = mem('mB', '這陣子正在認真減糖控制體重', {
      entities: ['減糖', '體重'],
      links: [{ targetId: 'mC', relation: 'related', weight: 0.88, note: '運動配合減糖' }],
    })
    const mC = mem('mC', '目標下個月跑完半馬', {
      entities: ['半馬'],
    })

    const wishlist: WishItem[] = [
      { id: 'w1', text: '連續兩週少喝珍奶', owner: 'user', done: false, createdAt: NOW - 3_600_000 },
    ]
    const diary: DiaryEntry[] = [
      {
        id: 'd1',
        content: '他今天聊到好想喝珍奶，感覺有點累。',
        moodEmoji: '🧋',
        stageTitle: '慢慢認得你',
        createdAt: NOW - 86_400_000,
      },
    ]
    const postcards: PostcardItem[] = []

    const seedScores = new Map<string, number>([['mA', 0.85]])
    const res = runAssociativeSpread({
      memories: [mA, mB, mC],
      seedScores,
      cooledIds: new Set(),
      staleEpisodeIds: new Set(),
      queryText: '今天好想喝珍奶發洩',
      crossModal: { wishlist, diary, postcards },
      nowMs: NOW,
    })

    const hitIds = res.spreadHits.map((h) => h.memory.id)
    expect(hitIds).toContain('mB')
    expect(hitIds).toContain('mC')
    expect(res.crossModalHits.some((c) => c.kind === 'wish')).toBe(true)
    expect(res.wovenHints.length).toBeGreaterThanOrEqual(1)
    expect(res.wovenHints[0]).toContain('減糖')
    expect(res.wovenHints[0]).toContain('願望瓶')
  })

  it('respects cooldowns and excludes superseded memories during spreading & recall', async () => {
    const state = createInitialPetState(NOW)
    const oldMem = mem('old', '正在找前端工作', {
      entities: ['前端', '工作'],
      supersededById: 'new',
    })
    const newMem = mem('new', '剛入職新公司做前端', {
      entities: ['前端', '新公司'],
    })

    const sel = await selectMemoriesForTurn({
      memories: [newMem, oldMem],
      queryText: '今天好累喔',
      settings: state.settings,
      recentTurns: [],
      nowMs: NOW,
      skipRemoteEmbedding: true,
    })

    expect(sel.core.some((m) => m.id === 'old')).toBe(false)
    expect(sel.recalled.some((m) => m.id === 'old')).toBe(false)
  })

  it('detects and surfaces due Open Loops without nagging cooled ones', () => {
    const due = detectLocalOpenLoopDueAt('明天要去大公司面試好緊張', NOW)
    expect(due).toBe(NOW + 24 * 3_600_000)

    const loopMem = mem('loop1', '明天要去大公司面試', {
      openLoopDueAt: NOW - 2 * 3_600_000, // due 2 hours ago
    })
    expect(pickDueOpenLoop([loopMem], new Set(), NOW)?.id).toBe('loop1')
    expect(pickDueOpenLoop([loopMem], new Set(['loop1']), NOW)).toBeNull()
  })

  it('runs Sleep Consolidation locally to backfill entities, link shared memories, and close expired loops', async () => {
    const state = createInitialPetState(NOW)
    state.memories = [
      mem('a', '很喜歡去淡水看夕陽'),
      mem('b', '上次在淡水吃了阿給超開心'),
      mem('c', '上週的簡報', { openLoopDueAt: NOW - 96 * 3_600_000 }), // > 72h overdue
    ]

    expect(shouldRunSleepConsolidation(state, NOW)).toBe(true)
    const local = runLocalGraphConsolidation(state.memories, NOW)
    expect(local.newLinksAdded).toBeGreaterThanOrEqual(1)
    expect(local.resolvedExpiredLoops).toBe(1)
    expect(local.memories.find((m) => m.id === 'c')?.openLoopResolvedAt).toBe(NOW)

    const full = await runSleepConsolidation({
      state,
      nowMs: NOW,
      skipRemoteLlm: true,
    })
    expect(full.newLinksAdded).toBeGreaterThanOrEqual(1)
    expect(full.usedLlm).toBe(false)

    // Cooldown prevents redundant runs within 18h
    state.sleep.lastConsolidatedAt = NOW
    expect(shouldRunSleepConsolidation(state, NOW + CONSOLIDATION_COOLDOWN_MS - 1000)).toBe(false)
  })

  it('upsertMemoryEdge preserves higher-priority causal/supersedes relations against related downgrades', () => {
    const withCausal = upsertMemoryEdge(undefined, {
      targetId: 'target-1',
      relation: 'causal',
      weight: 0.72,
      note: '因果關係',
      updatedAt: NOW,
    })
    const afterRelated = upsertMemoryEdge(withCausal, {
      targetId: 'target-1',
      relation: 'related',
      weight: 0.85,
      updatedAt: NOW + 1000,
    })
    expect(afterRelated).toHaveLength(1)
    expect(afterRelated[0].relation).toBe('causal')
    expect(afterRelated[0].weight).toBe(0.85)
    expect(afterRelated[0].note).toBe('因果關係')

    const withSupersedes = upsertMemoryEdge(afterRelated, {
      targetId: 'target-1',
      relation: 'supersedes',
      weight: 0.9,
      note: '狀態更新',
      updatedAt: NOW + 2000,
    })
    const afterSecondRelated = upsertMemoryEdge(withSupersedes, {
      targetId: 'target-1',
      relation: 'related',
      weight: 0.6,
      updatedAt: NOW + 3000,
    })
    expect(afterSecondRelated[0].relation).toBe('supersedes')
  })

  it('extractEntitiesLocal filters newly added noise stop-words while preserving real entities', () => {
    const ents = extractEntitiesLocal('當然要去哪裡測試一下台北拉麵')
    expect(ents).not.toContain('當然')
    expect(ents).not.toContain('哪裡')
    expect(ents).not.toContain('測試一下')
    expect(ents.some((e) => e.includes('台北') || e.includes('拉麵'))).toBe(true)
  })
})

