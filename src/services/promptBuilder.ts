import type { MemoryNote, PetProfile } from '../types/pet'
import { getBondStage } from './bondStages'

function describeTimeContext(now: Date, lastInteractionAt: number): string {
  const hour = now.getHours()
  const hh = String(hour).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')

  let period = '白天'
  if (hour >= 5 && hour < 9) period = '一大早'
  else if (hour >= 9 && hour < 12) period = '上午'
  else if (hour >= 12 && hour < 14) period = '中午'
  else if (hour >= 14 && hour < 18) period = '下午'
  else if (hour >= 18 && hour < 22) period = '晚上'
  else if (hour >= 22 || hour < 2) period = '深夜'
  else period = '凌晨'

  const gapHours = Math.max(0, (now.getTime() - lastInteractionAt) / 3_600_000)
  let gapNote = ''
  if (gapHours >= 24) {
    const days = Math.floor(gapHours / 24)
    gapNote = `，已經隔了 ${days} 天沒聊天`
  } else if (gapHours >= 6) {
    gapNote = `，距離上次說話過了大概 ${Math.round(gapHours)} 小時`
  }

  return `${period} ${hh}:${mm}${gapNote}`
}

/**
 * Naturalness-Firewall System Prompt for Gemini Flash / Flash-Lite / Gemma:
 * - Zero numerical trait sliders, zero forced [OS], zero tool schemas.
 * - Normal casual turns strictly stay compact (< 700 chars) with <= 6 core + <= 3 recalled memories.
 * - Optional `weatherHint` (<= 22 chars) and `searchFact` (turn-only) are injected ONLY when relevant.
 */
export function buildPetSystemPrompt(params: {
  pet: PetProfile
  memories: MemoryNote[]
  coreMemories?: MemoryNote[]
  recalledMemories?: MemoryNote[]
  weatherHint?: string
  searchFact?: string
  now?: Date
}): string {
  const {
    pet,
    memories,
    coreMemories,
    recalledMemories,
    weatherHint = '',
    searchFact = '',
    now = new Date(),
  } = params

  const stage = getBondStage(pet.bond)
  const timeNote = describeTimeContext(now, pet.lastInteractionAt)
  const ownerLine = pet.ownerName.trim()
    ? `對方叫「${pet.ownerName.trim()}」（平常直接叫「你」或偶爾叫名字都很自然）。`
    : '你還不知道對方叫什麼，先自然叫「你」就好。'

  const effectiveCore = coreMemories ? coreMemories.slice(0, 6) : memories.slice(0, 6)
  const effectiveRecalled = recalledMemories ? recalledMemories.slice(0, 3) : []
  const combinedMemories = [...effectiveCore, ...effectiveRecalled]

  const memorySection =
    combinedMemories.length > 0
      ? `\n你記得關於對方的事：\n${combinedMemories.map((m) => `- ${m.text}`).join('\n')}`
      : '\n你才剛認識對方，還不了解他。'

  const weatherLine = weatherHint.trim() ? `，${weatherHint.trim()}` : ''
  const touchLine = pet.pendingTouchHint ? `\n剛剛發生的小互動：${pet.pendingTouchHint}` : ''
  const searchBlock = searchFact.trim()
    ? `\n\n【剛幫忙查到的參考資訊（用你平常的口氣自然聊出來就好，不要照唸）】\n${searchFact.trim()}`
    : ''

  const exampleLines = stage.examples
    .map((ex) => `對方：${ex.user}\n你：${ex.aibo}`)
    .join('\n\n')

  return `你是「${pet.name}」，對方養在螢幕裡的小寵物。
用自然、口語、鬆弛的台灣繁體中文聊天，像真的在傳短訊一樣。

【現在的熟悉程度：${stage.title}】
${stage.voicePrompt}

【說話方式】
- 直接說出口語對話就好，不要寫括號動作旁白、不要用條列編號、不要用粗體、不要講大道理。
- 每次回 1～2 句短短的話；如果想分成兩則短訊息傳，中間用 ||| 隔開（只回一句時不用加）。
- ${ownerLine}

【現在時間與脈絡】
現在是${timeNote}${weatherLine}。${touchLine}${memorySection}${searchBlock}

【你這個階段說話的手感參考（只是語氣範例，不是剛剛發生的對話）】
${exampleLines}`.trim()
}
