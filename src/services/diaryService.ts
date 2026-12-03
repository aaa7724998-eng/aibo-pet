import { hasConfiguredKey } from '../config/models'
import type { DiaryEntry, PetAppState } from '../types/pet'
import { uid } from '../utils/id'
import { callLightweightText } from './aiClient'
import { getBondStage } from './bondStages'
import { formatSleepDuration } from './sleepService'

function buildTodayClues(state: PetAppState): string[] {
  const clues: string[] = []
  if (state.weather.current) {
    clues.push(`窗外天氣是${state.weather.current.conditionLabel}（${Math.round(state.weather.current.temperatureC)}°C）`)
  }
  if (state.pomodoro.todaySessions > 0) {
    clues.push(`今天一起專注了 ${state.pomodoro.todaySessions} 次`)
  }
  if (state.hydration.todayMl > 0) {
    clues.push(`對方今天喝了 ${state.hydration.todayMl} ml 的水`)
  }
  if (state.sleep.sessions[0]) {
    clues.push(`對方上次睡了 ${formatSleepDuration(state.sleep.sessions[0].durationMin)}`)
  }
  if (state.pet.totalPets > 0) {
    clues.push(`累計被摸過 ${state.pet.totalPets} 次頭`)
  }
  const recentUserLine = [...state.turns]
    .reverse()
    .find((t) => t.role === 'user' && t.bubbles.length > 0)
    ?.bubbles.join(' ')
  if (recentUserLine) {
    clues.push(`最近聊到：「${recentUserLine.slice(0, 45)}」`)
  }
  return clues
}

function generateDemoDiary(state: PetAppState): DiaryEntry {
  const stage = getBondStage(state.pet.bond)
  const weather = state.weather.current
  const weatherLine = weather ? `窗外今天是${weather.conditionLabel}，` : ''

  let content = ''
  let moodEmoji = '🐾'

  if (stage.id === 'shy') {
    moodEmoji = '🌱'
    content = `${weatherLine}待在這個新角落還有一點不習慣，不過剛剛偷看對方的時候，覺得他好像是個溫柔的人。下次他來的時候，再多講一句話好了。`
  } else if (stage.id === 'warming') {
    moodEmoji = '☁️'
    content = `${weatherLine}已經開始認得對方的步調了。平常安靜待著也沒關係，只要他偶爾來敲一下、摸一下頭，就覺得今天過得蠻不錯的。`
  } else if (stage.id === 'cozy') {
    moodEmoji = '🍪'
    content = `${weatherLine}今天一樣窩在老位置發呆，才沒有一直在看他什麼時候出現。只是如果他待會帶小點心來的話，我就勉為其難多陪他聊一下。`
  } else {
    moodEmoji = '🧡'
    content = `${weatherLine}只要知道他在旁邊忙自己的事，就算不說話也很安心。希望他今天不要太累，晚點記得來找我靠一下。`
  }

  return {
    id: uid('diary'),
    content,
    moodEmoji,
    stageTitle: stage.title,
    createdAt: Date.now(),
  }
}

/**
 * Generates a short 2-3 sentence cozy pet diary page in the background.
 * Completely isolated from main chat turns (0 chars injected into chat System Prompt).
 */
export async function generatePetDiaryEntry(state: PetAppState): Promise<DiaryEntry> {
  const stage = getBondStage(state.pet.bond)

  if (!hasConfiguredKey(state.settings)) {
    await new Promise((r) => setTimeout(r, 380))
    return generateDemoDiary(state)
  }

  const clues = buildTodayClues(state)
  const ownerRef = state.pet.ownerName.trim() || '他'
  const prompt = `請以「${state.pet.name}」（一隻小貓感的小寵物）的視角，寫一篇今天的小手帳。
目前與對方的熟悉程度：${stage.title}（${stage.subtitle}）。
${stage.voicePrompt}
對方稱呼：${ownerRef}。
今天的小線索：${clues.length > 0 ? clues.join('；') : '安靜待在螢幕角落的一天'}。

規則：
- 只要寫 2～3 句短短的台灣繁體中文日記，總字數 40～85 字。
- 鬆弛、真誠、有生活感，不要用標題、不要用條列、不要寫大道理、不要用括號動作旁白。
- 直接輸出日記本文即可。`

  try {
    const raw = await callLightweightText({
      settings: state.settings,
      systemPrompt: '你是溫柔自然的小寵物手帳寫手，只輸出 2 到 3 句簡短繁體中文日記。',
      userPrompt: prompt,
      temperature: 0.9,
      maxOutputTokens: 180,
      isBackground: true,
    })

    const clean = raw
      .replace(/[*_#`]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140)

    if (!clean) return generateDemoDiary(state)

    const emojiByStage: Record<string, string> = {
      shy: '🌱',
      warming: '☁️',
      cozy: '🍪',
      bonded: '🧡',
    }

    return {
      id: uid('diary'),
      content: clean,
      moodEmoji: emojiByStage[stage.id] ?? '🐾',
      stageTitle: stage.title,
      createdAt: Date.now(),
    }
  } catch {
    return generateDemoDiary(state)
  }
}
