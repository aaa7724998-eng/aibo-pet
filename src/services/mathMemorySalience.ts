import type { ChatTurn, MemoryCategory, MemoryKind, MemoryNote } from '../types/pet'
import { extractEntitiesLocal } from './associativeMemory'
import {
  detectLocalOpenLoopDueAt,
  extractLocalOwnerName,
  inferMemoryCategory,
} from './memoryObserver'
import { anchorRelativeDateInMemory, clamp, extractBigrams } from './textSimilarity'

export const TRIVIAL_UTTERANCE_RE =
  /^(?:早安|早啊|早|午安|晚安|安安|哈+|呵+|嘿+|嗨+|哈囉|好啊|好喔|好的|好|嗯+|對啊|對喔|對|是啊|沒錯|真的嗎|真的|謝謝你?|感謝|抱歉啦?|對不起|睡了|拜拜|掰掰|喔+|欸+|誒+|沒關係|還好|不知道|隨便|收的好好的|太好了|沒事)[！!？?。.…~～\s]*$/

const PET_DIRECTED_Q_RE =
  /^(?:那)?(?:你|妳|Aibo|小寵物).{0,26}(?:嗎|呢|什麼|怎麼|哪裡|哪個|誰|幾點|怎樣|願望|指指看|功能)[啊呀呢嗎啦誒欸？?\s]*$|^(?:那|然後|所以)?(?:你|妳|Aibo|小寵物).{0,22}(?:還是|有沒有|會不會|想不想|喜不喜歡|愛不愛|是不是|記不記得|要不要|可不可以)|^(?:那)?(?:你|妳|幫我)?(?:查查|查一下|幫我查|上網查|搜尋|找一下)|(?:感覺|覺得)怎麼樣[啊呀呢嗎？?\s]*$|^(?:又|剛)?(?:給你|幫你|讓你)(?:大?更新|許個願望|看|吃|升級)|(?:要不要|可以|幫我)(?:看看|查查|試試|找找).{0,18}$|^我(?:又|剛)?(?:幫你|給你)?更新了(?:你的(?:自我回憶|記憶|搜尋|功能)|.*(?:查得到|能力))|(?:外面|今天|現在)(?:感覺|天氣|做了)?(?:怎麼樣|什麼|好不好)[啊呀呢嗎？?\s]*$|^(?:在哪裡|怎麼去|帶我去|幫我導航|導航去|導航到)|模型出問題|連不上|當機|報錯|503|429/i

const META_APP_CHATTER_RE =
  /(?:把|讓|幫|給|將)?(?:你|妳|Aibo)的(?:程式|代碼|程式碼|記憶功能|記憶系統|搜尋功能|自我回憶|功能|系統|設定|模型|版本|bug)|(?:搞壞|弄壞|玩壞|改壞|修好|修復|重寫)(?:了)?(?:你|妳)?的?(?:程式|功能|系統|記憶)?|(?:讓|調|改|修|優化).{0,6}(?:你|妳|Aibo)的記憶|累積對話記[錄録]/i

export const TYPO_CORRECTION_RE =
  /^(?:講錯了?|說錯了?|打錯了?|更正|拍謝|不好意思)[\s，,、]*(?:是|才對)?.{0,10}$/

export const UNPUNCTUATED_QUESTION_RE =
  /(?:嗎|呢|什麼|啥|哪裡|哪兒|哪個|幾點|什麼時候|幾號|幾歲|多久|多少|怎麼樣|怎樣|是誰)[？?啊呀啦喔\s]*$/

export const META_UPDATE_CHATTER_RE =
  /^(?:我)?(?:又|剛|剛剛)?幫[你妳]更新了?[啦啊呀喔]?$|(?:也是|就是)(?:我)?要幫[你妳]更新的(?:一部分|地方|東西|功能)/

const EPHEMERAL_LOGISTICS_RE =
  /^(?:(?:就)?快要?睡覺了|準備睡覺了|還沒[\s，,]*再等等|這個時間該睡了|我先去睡|晚點聊|等一下再說|我還在慢慢感受|打字打錯|很早嗎|現在也不早了|又可以.*了嗎?|今天過一半了(?:[\s，,]*(?:明天要上班了?))?|一天(?:又)?快過完了|時間過好快|明天要上班了?|今天要上班[啦啊呀了]?|放兩天假而已[啊呀呢]?|已經放完了[啊呀呢]?|還沒[啊呀]?[\s，,]*上完今天的班才放|快上完班了(?:[\s，,]*終於[啊呀]?)?|明天再上一天就放假[啦啊呀]?|今天好多了[\s，,]*[在再]上.{1,3}天班就可以.*)$/

const DATED_PLAN_RE = /(?:大後天|後天|明天|明早|今晚|這一次|這次)/

const IDENTITY_ROLE_RE = /消防隊|替代役|服役|當兵|分隊|備勤|工程師|學生|護理師|醫生|老師|設計師|業務|廚師/
const DURABLE_REMINDER_RE = /以後.*(?:記得|告訴我|提醒我)|不想[再在]?偏頭痛/

const STRONG_DISCLOSURE_RE =
  /喜歡|最愛|愛喝|愛吃|常吃|討厭|不喜歡|不吃|吃不了|喝不了|不喝|不甜|太苦|過敏|體質|忌口|戒掉|不敢|怕|習慣|早起|熬夜|失眠|睡不著|點睡|晚睡|早睡|睡很晚|不熬夜|點起床|放假|耍廢|懶散|鄉下|住在|工作|上班|加班|消防隊|替代役|服役|當兵|備勤|分隊|值班|輪班|護理師|醫生|老師|設計師|業務|廚師|工程師|學生|寫程式|開發|更新|意識|貓|狗|養了|寵物|家人|朋友|目標|想學|在學|正在學|興趣|嗜好|減糖|減肥|運動|跑步|游泳|爬山|瑜珈|重訓|露營|攝影|烘焙|追劇|吉他|鋼琴|畫畫|咖啡|茶|拉麵|火鍋|巧克力|甜點|香菜|芋頭|榴槤|海鮮|素食|生日|星座|頭痛|偏頭痛|胃痛|感冒|面試|簡報|考試|出國|旅行|以後.*(?:記得|告訴我|提醒我)/

const DURABLE_PROFILE_RE =
  /喜歡|最愛|愛喝|愛吃|常吃|討厭|不喜歡|不吃|吃不了|喝不了|不喝|不甜|太苦|過敏|體質|忌口|戒掉|怕|習慣|早起|點睡|晚睡|早睡|睡很晚|不熬夜|點起床|放假|耍廢|懶散|鄉下|住在|工作|消防隊|替代役|服役|當兵|備勤|分隊|值班|輪班|護理師|醫生|老師|設計師|業務|廚師|工程師|學生|開發|更新|意識|貓|狗|養了|寵物|家人|目標|想學|在學|正在學|興趣|嗜好|減糖|運動|游泳|爬山|瑜珈|重訓|露營|攝影|烘焙|追劇|吉他|鋼琴|畫畫|巧克力|甜點|香菜|芋頭|榴槤|海鮮|素食|生日|星座|偏頭痛|以後.*(?:記得|告訴我|提醒我)/

const CONCEPT_ANCHOR_RE =
  /早起|熬夜|失眠|睡不著|點睡|晚睡|早睡|放假|週末|耍廢|懶散|鄉下|樹跟田|更新|開發|意識|額度|咖啡|拿鐵|珍奶|拉麵|火鍋|香菜|海鮮|素食|運動|跑步|游泳|爬山|瑜珈|重訓|減糖|減肥|工作|加班|面試|簡報|考試|旅行|出國|看海|露營|攝影|烘焙|追劇|吉他|鋼琴|頭痛|胃痛|感冒|貓|狗|生日|星座|畫畫|音樂|遊戲|寫程式/g

export interface MathCandidate {
  text: string
  salience: number
  kind: MemoryKind
  category: MemoryCategory
  entities: string[]
  openLoopDueAt?: number
}

export interface MathIngestResult {
  memories: MemoryNote[]
  addedMemory?: MemoryNote
  reinforcedMemory?: MemoryNote
  detectedOwnerName?: string
  bondDelta: number
}

export interface MathRebuildResult {
  memories: MemoryNote[]
  addedCount: number
  reinforcedCount: number
  detectedOwnerName?: string
}

export function extractConceptAnchors(text: string): string[] {
  const hits = text.match(CONCEPT_ANCHOR_RE) ?? []
  return Array.from(new Set(hits))
}

/**
 * Removes conversational filler particles & typo side-remarks without calling an LLM,
 * preserving the owner's authentic wording.
 */
export function cleanUtteranceForMemory(raw: string): string {
  let s = raw
    .replace(/\s+/g, ' ')
    .replace(/^[^，,。\s]{1,12}是[你妳]說的[啊呀啦喔]?[\s，,、]+/, '')
    .replace(/^(?:早安|午安|晚安)[啊呀喔啦]?[\s，,、！!]+/, '')
    .replace(
      /^(?:沒有啊|沒啊|沒有啦|對了|其實|然後|那個|欸|誒|嗯+|哈哈+|喔+|是啊|好啦|就是|好怪喔?|好誇張喔?|真假|真的假的|太扯了?|不會吧|我也不知道[誒欸啊]?|不知道[誒欸啊]?)[\s，,、。！!]+/g,
      ''
    )
    .replace(/[\s，,]*打字打錯(?:哈哈)?$/g, '')
    .replace(/[\s，,]*(?:哈哈+|呵呵+|啦|啊|喔|呢|耶|吧|誒|欸)[！!？?。.…~～\s]*$/g, '')
    .replace(/[。.…~～]+$/g, '')
    .trim()

  s = s.replace(/[\s，,]*(?:你覺得呢|你呢|對吧|是不是)$/, '').trim()
  return s.slice(0, 34)
}

function buildCorpusDf(turns: ChatTurn[], memories: MemoryNote[]): { df: Map<string, number>; totalDocs: number } {
  const df = new Map<string, number>()
  let totalDocs = 1
  for (const t of turns) {
    if (t.role !== 'user' || t.isPending) continue
    totalDocs++
    const uniq = new Set(extractBigrams(t.bubbles.join(' ')))
    for (const bg of uniq) df.set(bg, (df.get(bg) ?? 0) + 1)
  }
  for (const m of memories) {
    totalDocs++
    const uniq = new Set(extractBigrams(m.text))
    for (const bg of uniq) df.set(bg, (df.get(bg) ?? 0) + 1)
  }
  return { df, totalDocs }
}

function isTruncatedFragment(text: string): boolean {
  return /(?:但|可是|不過|因為|所以|如果|然後|而且)[\u4e00-\u9fff]?$/.test(text)
}

export function computeBondDeltaMath(userText: string, hasCandidate: boolean): number {
  const clean = userText.trim()
  if (TRIVIAL_UTTERANCE_RE.test(clean)) return 1
  if (hasCandidate && clean.length >= 14) return 3
  if (hasCandidate || clean.length >= 8) return 2
  return 1
}

/**
 * Pure-Math Salience Scorer (0 LLM calls, < 1ms):
 * Combines corpus TF-IDF information entropy, self-disclosure signal, Q->A context fusion,
 * and direction gating (filters pet-directed questions, greetings, and ephemeral logistics).
 */
export function evaluateUtteranceSalience(params: {
  userText: string
  previousPetPrompt?: string
  turns: ChatTurn[]
  memories: MemoryNote[]
  nowMs?: number
}): MathCandidate | null {
  const { userText, previousPetPrompt = '', turns, memories, nowMs = Date.now() } = params
  const raw = userText.trim()
  if (!raw || TRIVIAL_UTTERANCE_RE.test(raw)) return null
  if (PET_DIRECTED_Q_RE.test(raw)) return null
  if (META_APP_CHATTER_RE.test(raw)) return null
  if (TYPO_CORRECTION_RE.test(raw)) return null
  if (EPHEMERAL_LOGISTICS_RE.test(raw)) return null
  if (UNPUNCTUATED_QUESTION_RE.test(raw) || META_UPDATE_CHATTER_RE.test(raw)) return null

  if (/^(?:對了[\s，,]*)?(?:我叫做?|叫我|我的名字是)[\s：:]*[^\s，。！!？?]{1,10}[喔啊啦呀]?$/.test(raw)) {
    return null
  }

  let cleaned = cleanUtteranceForMemory(raw)
  if (!cleaned || TRIVIAL_UTTERANCE_RE.test(cleaned)) return null
  if (
    PET_DIRECTED_Q_RE.test(cleaned) ||
    META_APP_CHATTER_RE.test(cleaned) ||
    TYPO_CORRECTION_RE.test(cleaned) ||
    EPHEMERAL_LOGISTICS_RE.test(cleaned) ||
    UNPUNCTUATED_QUESTION_RE.test(cleaned) ||
    META_UPDATE_CHATTER_RE.test(cleaned)
  ) {
    return null
  }
  if (isTruncatedFragment(cleaned)) return null

  const isStrongShort = /^(?:睡不著|好失眠|偏頭痛|胃好痛|感冒了|好焦慮)$/.test(cleaned)
  if (!isStrongShort && cleaned.length < 5) return null
  if (/^(?:放假的一天|今天放假|明天也?放假)(?:[\s，,]*真開心)?$/.test(cleaned)) return null

  const isAnsweringPetQ = /[？?嗎什麼怎麼]/.test(previousPetPrompt)
  if (isAnsweringPetQ && cleaned.length <= 10 && /做什麼|幹嘛/.test(previousPetPrompt)) {
    const prevUser = [...turns]
      .reverse()
      .find((t) => t.role === 'user' && t.bubbles.join(' ').trim() !== raw)
    const prevTxt = prevUser?.bubbles.join(' ') ?? ''
    if (/放假|週末|假日/.test(prevTxt) && !/放假|週末|假日/.test(cleaned)) {
      cleaned = `放假${cleaned}`
    }
  }

  if (cleaned.length <= 12 && /不甜|太苦|太辣|吃不了|喝不了|不敢吃|不敢喝/.test(cleaned)) {
    const FOOD_CONTEXT_RE =
      /(黑?巧克力|咖啡|抹茶|奶茶|拉麵|火鍋|香菜|芋頭|榴槤|海鮮|牛奶|起司)/
    let foodMatch = previousPetPrompt.match(FOOD_CONTEXT_RE)?.[1]
    if (!foodMatch) {
      const prevUser = [...turns]
        .reverse()
        .find((t) => t.role === 'user' && t.bubbles.join(' ').trim() !== raw)
      foodMatch = prevUser?.bubbles.join(' ').match(FOOD_CONTEXT_RE)?.[1]
    }
    if (foodMatch) {
      const baseFood = foodMatch.replace(/^黑/, '')
      if (!cleaned.includes(baseFood)) {
        cleaned = `${baseFood}${cleaned}`.slice(0, 34)
      }
    }
  }

  if (/[？?]$/.test(raw) && !STRONG_DISCLOSURE_RE.test(cleaned)) return null
  if (/^(?:那|然後|所以)?(?:你|妳)/.test(cleaned) && !/(?:幫你|讓你|陪你|帶你|給你|更新你)/.test(cleaned)) {
    return null
  }

  const { df, totalDocs } = buildCorpusDf(turns, memories)
  const bgs = Array.from(new Set(extractBigrams(cleaned)))
  if (bgs.length === 0) return null

  const idfSum = bgs.reduce((acc, b) => acc + Math.log((totalDocs + 1) / ((df.get(b) ?? 0) + 1)) + 1, 0)
  const avgIdf = idfSum / bgs.length
  const maxPossibleIdf = Math.log(totalDocs + 1) + 1
  const idfNorm = clamp(avgIdf / Math.max(1.8, maxPossibleIdf), 0, 1)

  const hasStrongDisclosure = STRONG_DISCLOSURE_RE.test(cleaned)
  const hasSelfPronoun = /(?:我|這裡|家|自己|每天|平常|最近|放假|明天|後天|這週|下週)/.test(cleaned)
  const anchors = extractConceptAnchors(cleaned)
  const entities = Array.from(new Set([...anchors, ...extractEntitiesLocal(cleaned, 5)])).slice(0, 5)

  const disclosureScore = hasStrongDisclosure ? 1 : hasSelfPronoun ? 0.55 : 0.15
  const entityScore = clamp(entities.length / 3, 0, 1)
  const lenScore = isStrongShort ? 0.85 : clamp((cleaned.length - 3) / 14, 0, 1)
  const answerBoost = isAnsweringPetQ && hasStrongDisclosure ? 0.12 : 0

  const salience = Number(
    clamp(
      idfNorm * 0.34 + disclosureScore * 0.36 + entityScore * 0.16 + lenScore * 0.14 + answerBoost,
      0,
      1
    ).toFixed(3)
  )

  if (salience < 0.56 || (!hasStrongDisclosure && entities.length < 2)) {
    return null
  }

  const isDatedPlan = DATED_PLAN_RE.test(cleaned)
  const anchoredText = anchorRelativeDateInMemory(cleaned, nowMs)

  let category: MemoryCategory = inferMemoryCategory(cleaned)
  if (IDENTITY_ROLE_RE.test(cleaned)) {
    category = 'identity'
  } else if (DURABLE_REMINDER_RE.test(cleaned)) {
    category = 'habit'
  } else if (isDatedPlan && category === 'identity') {
    category = 'event'
  } else if (category === 'event') {
    if (/鄉下|住在/.test(cleaned)) category = 'identity'
    else if (/早起|耍廢|懶散|熬夜|失眠|睡不著/.test(cleaned)) category = 'habit'
    else if (/更新|開發|意識/.test(cleaned)) category = 'goal'
  }
  const openLoopDueAt = detectLocalOpenLoopDueAt(raw, nowMs)
  const isDurableRoleOrReminder =
    !isDatedPlan && (IDENTITY_ROLE_RE.test(cleaned) || DURABLE_REMINDER_RE.test(cleaned))
  const kind: MemoryKind = isDurableRoleOrReminder
    ? 'profile'
    : isDatedPlan || openLoopDueAt || /睡不著|失眠|這兩天/.test(cleaned)
      ? 'episode'
      : DURABLE_PROFILE_RE.test(cleaned)
        ? 'profile'
        : 'episode'

  return {
    text: anchoredText,
    salience,
    kind,
    category,
    entities,
    openLoopDueAt,
  }
}

export { extractLocalOwnerName }

const MAX_GRAPH_LINKS = 6

function normalizeVector(vec: number[]): number[] {
  let norm = 0
  for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i]
  const denom = Math.sqrt(norm)
  if (denom === 0) return vec
  return vec.map((x) => Number((x / denom).toFixed(6)))
}

export function updateCentroid(
  prev: number[] | undefined,
  next: number[] | null | undefined,
  prevCount: number
): number[] | undefined {
  if (!next || next.length === 0) return prev
  if (!prev || prev.length !== next.length) return next
  const n = Math.max(1, prevCount)
  const merged = prev.map((v, idx) => (v * n + next[idx]) / (n + 1))
  return normalizeVector(merged)
}

export function upsertGraphEdge(
  links: MemoryNote['links'],
  edge: NonNullable<MemoryNote['links']>[number]
): NonNullable<MemoryNote['links']> {
  const list = [...(links ?? [])]
  const idx = list.findIndex((l) => l.targetId === edge.targetId)
  if (idx >= 0) {
    const prev = list[idx]
    list[idx] = {
      targetId: edge.targetId,
      relation:
        prev.relation === 'causal' || prev.relation === 'supersedes'
          ? prev.relation
          : edge.relation,
      weight: Math.max(prev.weight, edge.weight),
      note: edge.note || prev.note,
      updatedAt: edge.updatedAt,
    }
  } else {
    list.push(edge)
  }
  return list
    .sort((a, b) => b.weight - a.weight || (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, MAX_GRAPH_LINKS)
}

export function mergeMatchedMetadata(
  mem: MemoryNote,
  bestPrev: MemoryNote
): MemoryNote {
  return {
    ...mem,
    links: [],
    ...(bestPrev.text === mem.text ? { id: bestPrev.id } : {}),
    ...(bestPrev.embedding
      ? { embedding: bestPrev.embedding, embeddingModel: bestPrev.embeddingModel }
      : {}),
    ...(typeof bestPrev.lastMentionedAt === 'number'
      ? { lastMentionedAt: bestPrev.lastMentionedAt }
      : {}),
    ...(typeof bestPrev.mentionCount === 'number'
      ? { mentionCount: bestPrev.mentionCount }
      : {}),
    ...(bestPrev.openLoopResolvedAt
      ? { openLoopResolvedAt: bestPrev.openLoopResolvedAt }
      : {}),
  }
}
