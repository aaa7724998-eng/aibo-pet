import type { ChatTurn, MemoryNote, PetProfile } from '../types/pet'
import { getCompanionRank } from './bondProgression'
import { type FewShotPair, getBondStage } from './bondStages'
import { describeRichTimeContext } from './contextAssembler'
import {
  formatMemoryForPetPerspective,
  partitionMemoriesBySubject,
} from './memoryPerspective'

/**
 * Converts an AI-perspective `pendingTouchHint` (where 對方 = user, 你 = pet)
 * into a clean user-facing chat action note (where 你 = user, petName = pet).
 */
export function formatTouchHintForUser(touchHint: string, petName: string): string {
  const clean = touchHint.trim()
  if (!clean) return ''
  const name = petName.trim() || 'Aibo'
  if (!clean.includes('對方')) return clean
  return clean.replace(/你/g, name).replace(/對方/g, '你')
}

/**
 * Infers a tiny (<= 34 char) conversational cadence hint from the USER's own recent messages
 * so Aibo naturally mirrors the owner's texting rhythm & punctuation instead of echoing her own
 * past formatting loop. Returns empty string until >= 3 meaningful user turns exist.
 */
export function inferUserStyleHint(turns: ChatTurn[]): string {
  const userTexts = turns
    .filter((t) => t.role === 'user' && !t.isError && !t.isPending)
    .map((t) => t.bubbles.join(' ').trim())
    .filter((txt) => txt.length >= 2)
    .slice(-10)

  if (userTexts.length < 3) return ''

  const avgLen = userTexts.reduce((sum, s) => sum + s.length, 0) / userTexts.length
  const periodRatio = userTexts.filter((s) => /。$/.test(s)).length / userTexts.length
  const spacePauseRatio =
    userTexts.filter((s) => /[\u4e00-\u9fff]\s+[\u4e00-\u9fff]/.test(s)).length / userTexts.length
  const casualRatio =
    userTexts.filter((s) => /哈哈|笑死|欸|誒|耶|啊|啦|喔|齁/.test(s)).length / userTexts.length

  const cues: string[] = []
  if (periodRatio <= 0.15) {
    cues.push(spacePauseRatio >= 0.25 ? '不太用句號、習慣口語斷句' : '不太用句號')
  }
  if (avgLen <= 14) {
    cues.push('偏好簡短輕鬆的短訊')
  } else if (avgLen >= 28) {
    cues.push('偶爾會多聊幾句心裡話')
  } else if (casualRatio >= 0.3) {
    cues.push('語氣很放鬆自然')
  }

  if (cues.length === 0) return ''
  return `對方平常傳訊${cues.slice(0, 2).join('、')}，自然跟著這種節奏聊就好。`
}

/**
 * Extracts up to `maxCount` user-starred assistant replies together with their preceding user message
 * so Aibo organically absorbs her owner's favorite natural cadence without adding extra prompt bloat.
 */
export function extractLikedVoicePairs(turns: ChatTurn[], maxCount = 2): FewShotPair[] {
  const pairs: FewShotPair[] = []
  const seen = new Set<string>()

  for (let i = turns.length - 1; i >= 0; i--) {
    const turn = turns[i]
    if (turn.role !== 'assistant' || !turn.liked || turn.isError || turn.isPending) continue
    const aiboText = turn.bubbles
      .map((b) => b.trim())
      .filter(Boolean)
      .join(' ||| ')
      .slice(0, 80)
    if (!aiboText || seen.has(aiboText)) continue

    // Find the immediately preceding user turn
    let userText = ''
    for (let j = i - 1; j >= 0; j--) {
      if (turns[j].role === 'user') {
        userText = turns[j].bubbles
          .map((b) => b.trim())
          .filter(Boolean)
          .join(' ')
          .slice(0, 48)
        break
      }
    }
    if (!userText) continue

    seen.add(aiboText)
    pairs.push({ user: userText, aibo: aiboText })
    if (pairs.length >= maxCount) break
  }

  return pairs.reverse()
}

/**
 * Naturalness-Firewall System Prompt for Gemini Flash / Flash-Lite / Gemma:
 * - Zero numerical trait sliders, zero forced [OS], zero tool schemas.
 * - Normal casual turns strictly stay compact (< 700 chars) with <= 6 core + <= 3 recalled memories.
 * - Optional `weatherHint`, `sleepHint`, `extraContext` (<= 75 chars), `userStyleHint`,
 *   and `searchFact` (turn-only) are injected ONLY when relevant.
 * - `likedVoicePairs` (up to 2) REPLACE trailing default examples so prompt size never bloats!
 */
export interface BuiltPromptResult {
  prompt: string
  shed: string[]
}

export function buildPetSystemPromptDetailed(params: {
  pet: PetProfile
  memories: MemoryNote[]
  coreMemories?: MemoryNote[]
  recalledMemories?: MemoryNote[]
  wovenMemoryHints?: string[]
  likedVoicePairs?: FewShotPair[]
  userStyleHint?: string
  weatherHint?: string
  sleepHint?: string
  extraContext?: string
  subconsciousNote?: string
  proactiveSeed?: string
  searchFact?: string
  rhythmHint?: string
  suppressWeekendTag?: boolean
  now?: Date
}): BuiltPromptResult {
  const {
    pet,
    memories,
    coreMemories,
    recalledMemories,
    wovenMemoryHints = [],
    likedVoicePairs = [],
    userStyleHint = '',
    weatherHint = '',
    sleepHint = '',
    extraContext = '',
    subconsciousNote = '',
    proactiveSeed = '',
    searchFact = '',
    rhythmHint = '',
    suppressWeekendTag = false,
    now = new Date(),
  } = params

  const stage = getBondStage(pet.bond)
  const baseTimeNote = describeRichTimeContext(now, pet.lastChatAt ?? pet.lastInteractionAt, {
    suppressWeekendTag,
  })
  const cleanRhythm = rhythmHint.trim()
  const timeNote = cleanRhythm ? `${baseTimeNote}${cleanRhythm}` : baseTimeNote
  const ownerLine = pet.ownerName.trim()
    ? `對方叫「${pet.ownerName.trim()}」（平常直接叫「你」或偶爾叫名字都很自然）。`
    : '你還不知道對方叫什麼，先自然叫「你」就好。'

  const effectiveCore = coreMemories ? coreMemories.slice(0, 6) : memories.slice(0, 6)
  const effectiveRecalled = recalledMemories ? recalledMemories.slice(0, 6) : []
  const effectiveWoven = wovenMemoryHints
    .map((h) => h.trim())
    .filter(Boolean)
    .slice(0, 2)

  const { ownerMemories: coreOwner, petMemories: corePet } = partitionMemoriesBySubject(effectiveCore)
  const { ownerMemories: recalledOwner, petMemories: recalledPet } =
    partitionMemoriesBySubject(effectiveRecalled)
  const allPetSelfMemories = [...corePet, ...recalledPet].slice(0, 4)
  const perspectiveOpts = { ownerName: pet.ownerName, now }

  const touchLine = pet.pendingTouchHint ? `\n剛剛發生的小互動：${pet.pendingTouchHint}` : ''
  const subconsciousLine = subconsciousNote.trim()
    ? `\n你剛順手做的事：${subconsciousNote.trim()}`
    : ''
  const proactiveLine = proactiveSeed.trim()
    ? `\n你心裡剛浮現的小念頭：${proactiveSeed.trim()}`
    : ''
  const styleLine = userStyleHint.trim() ? `\n- ${userStyleHint.trim()}` : ''
  const searchBlock = searchFact.trim()
    ? `\n\n【剛幫忙查到的參考資訊（用你平常的口氣自然聊出來就好）】\n${searchFact.trim()}`
    : ''

  // Keep total few-shot count fixed at 5 by replacing trailing defaults with owner-starred pairs
  const cappedLiked = likedVoicePairs.slice(0, 2)
  const effectiveExamples = [
    ...stage.examples.slice(0, Math.max(3, stage.examples.length - cappedLiked.length)),
    ...cappedLiked,
  ]

  const exampleLines = effectiveExamples
    .map((ex) => `對方：${ex.user}\n你：${ex.aibo}`)
    .join('\n\n')

  const renderPrompt = (opts: {
    coreOwner: MemoryNote[]
    recalledOwner: MemoryNote[]
    woven: string[]
    extra: string
    petSelf: MemoryNote[]
  }): string => {
    let memorySection = ''
    if (
      memories.length === 0 &&
      effectiveCore.length === 0 &&
      effectiveRecalled.length === 0 &&
      opts.woven.length === 0
    ) {
      memorySection = '\n你才剛認識對方，還不了解他。'
    } else {
      if (opts.coreOwner.length > 0) {
        memorySection += `\n你平常知道關於對方的事：\n${opts.coreOwner
          .map((m) => `- ${formatMemoryForPetPerspective(m, perspectiveOpts)}`)
          .join('\n')}`
      }
      if (opts.recalledOwner.length > 0) {
        memorySection += `\n聊到這裡，你剛好想到：\n${opts.recalledOwner
          .map((m) => `- ${formatMemoryForPetPerspective(m, perspectiveOpts)}`)
          .join('\n')}`
      }
      if (opts.petSelf.length > 0) {
        memorySection += `\n你曾說過關於自己的事：\n${opts.petSelf
          .map((m) => `- ${formatMemoryForPetPerspective(m, perspectiveOpts)}`)
          .join('\n')}`
      }
      if (opts.woven.length > 0) {
        memorySection += `\n心裡順帶浮現的小聯想：\n${opts.woven.map((w) => `- ${w}`).join('\n')}`
      }
    }

    const ambientBits = [weatherHint.trim(), sleepHint.trim(), opts.extra.trim()].filter(Boolean)
    const ambientSuffix = ambientBits.length > 0 ? `，${ambientBits.join('，')}` : ''

    return `你是「${pet.name}」，對方養在螢幕裡的小寵物。
用自然、口語、鬆弛的台灣繁體中文聊天，像真的在傳短訊一樣。

【現在的熟悉程度：${getCompanionRank(pet.bond).level >= 5 ? getCompanionRank(pet.bond).title : stage.title}】
${stage.voicePrompt}

【說話方式】
- 直接說出口語對話，不要寫括號旁白、條列編號、粗體或大道理。
- 平常回 1 句短話就好；真的想補一句時才用 ||| 隔開成 2 則短訊。
- ${ownerLine}${styleLine}

【現在時間與脈絡】
現在是${timeNote}${ambientSuffix}。${touchLine}${subconsciousLine}${proactiveLine}${memorySection}${searchBlock}

【你這個階段說話的手感參考（只是語氣範例，不是剛剛發生的對話）】
${exampleLines}`.trim()
  }

  // Dynamic budget guard on non-search turns: NEVER trims tool results (subconsciousLine) or searchBlock;
  // sheds lower-priority background embellishments before explicit intent extraContext.
  const MAX_NON_SEARCH_CHARS = 960
  let curCoreOwner = coreOwner
  let curRecalledOwner = recalledOwner
  let curWoven = effectiveWoven
  let curExtra = extraContext
  let curPetSelf = allPetSelfMemories
  const renderCurPrompt = () =>
    renderPrompt({
      coreOwner: curCoreOwner,
      recalledOwner: curRecalledOwner,
      woven: curWoven,
      extra: curExtra,
      petSelf: curPetSelf,
    })

  const shed: string[] = []
  const markShed = (label: string) => {
    if (!shed.includes(label)) shed.push(label)
  }

  let prompt = renderCurPrompt()

  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curWoven.length > 0) {
    markShed('woven')
    curWoven = curWoven.slice(0, 1)
    prompt = renderCurPrompt()
    if (prompt.length > MAX_NON_SEARCH_CHARS) {
      curWoven = []
      prompt = renderCurPrompt()
    }
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curPetSelf.length > 2) {
    markShed('petSelf')
    curPetSelf = curPetSelf.slice(0, 2)
    prompt = renderCurPrompt()
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curPetSelf.length > 0) {
    markShed('petSelf')
    curPetSelf = curPetSelf.slice(0, 1)
    prompt = renderCurPrompt()
    if (prompt.length > MAX_NON_SEARCH_CHARS) {
      curPetSelf = []
      prompt = renderCurPrompt()
    }
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curCoreOwner.length > 1) {
    markShed('coreOwner')
    curCoreOwner = curCoreOwner.slice(0, 2)
    prompt = renderCurPrompt()
    if (prompt.length > MAX_NON_SEARCH_CHARS && curCoreOwner.length > 1) {
      curCoreOwner = curCoreOwner.slice(0, 1)
      prompt = renderCurPrompt()
    }
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curExtra.trim()) {
    markShed('extraContext')
    curExtra = ''
    prompt = renderCurPrompt()
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curRecalledOwner.length > 3) {
    markShed('recalledOwner')
    curRecalledOwner = curRecalledOwner.slice(0, 3)
    prompt = renderCurPrompt()
  }
  if (!searchBlock && prompt.length > MAX_NON_SEARCH_CHARS && curRecalledOwner.length > 2) {
    markShed('recalledOwner')
    curRecalledOwner = curRecalledOwner.slice(0, 2)
    prompt = renderCurPrompt()
  }

  return { prompt, shed }
}

export function buildPetSystemPrompt(params: Parameters<typeof buildPetSystemPromptDetailed>[0]): string {
  return buildPetSystemPromptDetailed(params).prompt
}
