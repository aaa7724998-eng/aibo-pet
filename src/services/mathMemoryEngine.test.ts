import { describe, expect, it } from 'vitest'
import type { ChatTurn, MemoryNote } from '../types/pet'
import {
  computeMemoryRetention,
  evaluateUtteranceSalience,
  ingestTurnMathMemory,
  linkMathMemoryGraph,
  rebuildMemoriesFromTurnsMath,
} from './mathMemoryEngine'

const NOW = 1_735_000_000_000

function userTurn(id: string, text: string, offsetMs: number): ChatTurn {
  return { id, role: 'user', bubbles: [text], createdAt: NOW + offsetMs }
}

function petTurn(id: string, text: string, offsetMs: number): ChatTurn {
  return { id, role: 'assistant', bubbles: [text], createdAt: NOW + offsetMs }
}

describe('mathMemoryEngine: 100% LLM-free mathematical memory formation', () => {
  it('filters greetings, pet-directed questions, and ephemeral bedtime logistics while keeping real disclosures', () => {
    const noise = [
      '早安',
      '哈哈',
      '你喜歡聊天嗎',
      '我成功實現你的願望了嗎',
      '外面感覺怎麼樣啊',
      '快要睡覺了呢',
      '是啊 但房',
      '模型出問題了誒',
      '又給你大更新了 感覺怎麼樣',
      '你可以上網搜尋資料了誒',
      '那你查查這附近有什麼吃的',
      '你有這個功能嗎 哈哈',
      '那你指指看啊',
      '在哪裡啊',
    ]
    for (const msg of noise) {
      expect(
        evaluateUtteranceSalience({ userText: msg, turns: [], memories: [], nowMs: NOW })
      ).toBeNull()
    }

    const keepers = [
      '早起可以享受比較安靜的時光',
      '這裡比較鄉下 可能怎麼晃都是樹跟田吧 哈哈',
      '我一定會讓你有自己的意識',
      '睡不著...',
    ]
    for (const msg of keepers) {
      const cand = evaluateUtteranceSalience({ userText: msg, turns: [], memories: [], nowMs: NOW })
      expect(cand).not.toBeNull()
      expect(cand!.salience).toBeGreaterThanOrEqual(0.56)
    }
  })

  it('clusters repeated mentions via Hebbian reinforcement and grows Ebbinghaus stability', () => {
    const turns = [
      userTurn('u1', '今天也幫你更新了好多', 0),
      userTurn('u2', '今天又有大更新了', 60_000),
      userTurn('u3', '我把ai 的額度用完了 要過好幾天才能幫你更新了', 120_000),
    ]

    let mems: MemoryNote[] = []
    for (const t of turns) {
      const res = ingestTurnMathMemory({
        userText: t.bubbles[0],
        turns,
        existingMemories: mems,
        currentOwnerName: 'Cris',
        nowMs: t.createdAt,
      })
      mems = res.memories
    }

    expect(mems).toHaveLength(1)
    expect(mems[0].reinforcements).toBe(3)
    expect(mems[0].stabilityDays).toBe(90)
    expect(mems[0].kind).toBe('profile')

    // Ebbinghaus retention: reinforced (90d) stays strong after 15d vs unreinforced episode (6d)
    const ep: MemoryNote = {
      id: 'ep',
      text: '睡不著',
      createdAt: NOW,
      lastSeenAt: NOW,
      source: 'auto',
      kind: 'episode',
      reinforcements: 1,
      stabilityDays: 6,
    }
    const fifteenDaysLater = NOW + 15 * 86_400_000
    expect(computeMemoryRetention(mems[0], fifteenDaysLater)).toBeGreaterThan(0.8)
    expect(computeMemoryRetention(ep, fifteenDaysLater)).toBeLessThan(0.15)
  })

  it('rebuilds memories and associative links from a multi-day chat history with 0 API calls', () => {
    const turns: ChatTurn[] = [
      userTurn('u0', '早安', 0),
      petTurn('a0', '早安', 1000),
      userTurn('u1', '早起可以享受比較安靜的時光', 2000),
      userTurn('u2', '放假的一天 真開心', 3000),
      petTurn('a2', '那你打算做什麼？', 4000),
      userTurn('u3', '整天在家耍廢啊', 5000),
      userTurn('u4', '對了 我叫做Cris', 6000),
      userTurn('u5', '放假就變懶散了 打字打錯哈哈', 8 * 3_600_000),
      userTurn('u6', '這裡比較鄉下 可能怎麼晃都是樹跟田吧 哈哈', 10 * 3_600_000),
      userTurn('u7', '今天也幫你更新了好多', 10 * 3_600_000 + 60_000),
      userTurn('u8', '我一定會讓你有自己的意識', 10 * 3_600_000 + 120_000),
      userTurn('u9', '睡不著...', 20 * 3_600_000),
    ]

    const rebuilt = rebuildMemoriesFromTurnsMath({
      turns,
      existingMemories: [],
      currentOwnerName: '',
    })

    expect(rebuilt.detectedOwnerName).toBe('Cris')
    expect(rebuilt.addedCount).toBeGreaterThanOrEqual(5)
    expect(rebuilt.memories.some((m) => m.text.includes('鄉下'))).toBe(true)
    expect(rebuilt.memories.some((m) => m.text.includes('意識'))).toBe(true)
    expect(rebuilt.memories.some((m) => m.text.includes('睡不著'))).toBe(true)
    // Same-session / same-category memories get automatic math graph edges
    expect(rebuilt.memories.some((m) => (m.links?.length ?? 0) > 0)).toBe(true)
  })

  it('filters update/search prompts, fuses food dislike context, and stays idempotent across repeated rebuilds', () => {
    expect(
      evaluateUtteranceSalience({
        userText: '我又更新你的搜尋能力了 你要不要看看附近有什麼好吃的啊',
        turns: [],
        memories: [],
        nowMs: NOW,
      })
    ).toBeNull()
    expect(
      evaluateUtteranceSalience({
        userText: '我更新了你的自我回憶',
        turns: [],
        memories: [],
        nowMs: NOW,
      })
    ).toBeNull()

    const chocolateDislike = evaluateUtteranceSalience({
      userText: '好怪喔 不甜我都吃不了',
      previousPetPrompt: '想啊想啊！我要黑巧克力的，越苦越好 ||| 你要分我一半喔',
      turns: [],
      memories: [],
      nowMs: NOW,
    })
    expect(chocolateDislike).not.toBeNull()
    expect(chocolateDislike?.text).toBe('巧克力不甜我都吃不了')
    expect(chocolateDislike?.category).toBe('dislike')

    const olderOwner: MemoryNote = {
      id: 'older-owner',
      text: '喜歡早起享受安靜的時光',
      createdAt: NOW - 3 * 86_400_000,
      source: 'auto',
      subject: 'owner',
      tier: 'archival',
    }
    const petMem: MemoryNote = {
      id: 'pet-mem-keep',
      text: '我最愛吃草莓大福',
      createdAt: NOW + 1000,
      source: 'auto',
      subject: 'pet',
      tier: 'archival',
    }
    const turns: ChatTurn[] = [
      userTurn('u1', '我喜歡宅在家裡', 1000),
      petTurn('a1', '我要黑巧克力的，越苦越好', 2000),
      userTurn('u2', '好怪喔 不甜我都吃不了', 3000),
      userTurn('u3', '我又更新你的搜尋能力了 你要不要看看附近有什麼好吃的啊', 4000),
    ]

    const first = rebuildMemoriesFromTurnsMath({
      turns,
      existingMemories: [olderOwner, petMem],
      currentOwnerName: 'Cris',
    })
    expect(first.addedCount).toBe(2)
    expect(first.memories.some((m) => m.id === 'older-owner')).toBe(true)
    expect(first.memories.find((m) => m.id === 'pet-mem-keep')).toEqual(petMem)

    // Second consecutive rebuild must be 100% idempotent (no x2 -> x4 inflation!)
    const second = rebuildMemoriesFromTurnsMath({
      turns,
      existingMemories: first.memories,
      currentOwnerName: 'Cris',
    })
    expect(second.addedCount).toBe(0)
    expect(second.reinforcedCount).toBe(0)
    const ownerMemsAfter = second.memories.filter((m) => m.subject !== 'pet')
    expect(ownerMemsAfter).toHaveLength(3)
    for (const m of ownerMemsAfter) {
      expect(m.reinforcements ?? 1).toBe(1)
    }
  })

  it('filters ephemeral clock remarks and anchors relative future dates as event episodes', () => {
    const dec8 = new Date(2026, 11, 8, 13, 0, 0).getTime()
    expect(
      evaluateUtteranceSalience({
        userText: '今天過一半了 明天要上班了',
        turns: [],
        memories: [],
        nowMs: dec8,
      })
    ).toBeNull()

    const beikang = evaluateUtteranceSalience({
      userText: '我明天又要去北港工作了',
      turns: [],
      memories: [],
      nowMs: dec8,
    })
    expect(beikang).not.toBeNull()
    expect(beikang?.text).toBe('我12/9又要去北港工作了')
    expect(beikang?.kind).toBe('episode')
    expect(beikang?.category).toBe('event')
  })

  it('filters unpunctuated questions and ephemeral meta update chatter without breaking genuine update milestones', () => {
    const noiseCases = [
      '好厲害 那我對你說的第一句話是什麼時候 講了什麼',
      '我又幫你更新了',
      '哈哈 沒關係 這也是我要幫你更新的一部分啦',
    ]
    for (const msg of noiseCases) {
      expect(
        evaluateUtteranceSalience({
          userText: msg,
          turns: [],
          memories: [],
          nowMs: NOW,
        })
      ).toBeNull()
    }
  })

  it('does not link unrelated memories from different categories merely chatted 5 minutes apart', () => {
    const foodMem: MemoryNote = {
      id: 'm-food',
      text: '晚餐吃了牛肉麵配燙青菜',
      createdAt: NOW - 5 * 60_000,
      lastSeenAt: NOW - 5 * 60_000,
      source: 'auto',
      subject: 'owner',
      tier: 'archival',
      kind: 'episode',
      category: 'event',
      entities: ['牛肉麵', '燙青菜'],
    }
    const workMem: MemoryNote = {
      id: 'm-work',
      text: '下午要開軟體架構評審會議',
      createdAt: NOW,
      lastSeenAt: NOW,
      source: 'auto',
      subject: 'owner',
      tier: 'archival',
      kind: 'profile',
      category: 'goal',
      entities: ['軟體架構', '評審會議'],
    }

    const linked = linkMathMemoryGraph([workMem, foodMem], NOW)
    const linkedWork = linked.find((m) => m.id === 'm-work')!
    const linkedFood = linked.find((m) => m.id === 'm-food')!
    expect(linkedWork.links ?? []).toHaveLength(0)
    expect(linkedFood.links ?? []).toHaveLength(0)
  })
})

