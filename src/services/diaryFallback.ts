import type { DiaryEntry, PetAppState } from '../types/pet'
import { uid } from '../utils/id'
import { getBondStage } from './bondStages'

export const QUIET_DAY_SEEDS = [
  '靠在角落看著窗外光線慢慢暗下來，小小打了兩個盹',
  '把螢幕角落整理成最舒服的角度，一邊發呆一邊算時間',
  '安靜聽著外面的風聲，心裡想著對方今天應該在忙正事',
  '把下巴靠在手邊晃來晃去，偷偷數著螢幕今天亮了幾次',
  '窩在溫暖的角落伸了個懶腰，決定等他忙完再慢慢黏過去',
]

export const DIARY_STAGE_EMOJI: Record<string, string> = {
  shy: '🌱',
  warming: '☁️',
  cozy: '🍪',
  bonded: '🧡',
}

export function hashDateSeed(dateKey: string): number {
  let h = 0
  for (let i = 0; i < dateKey.length; i++) {
    h = (h * 31 + dateKey.charCodeAt(i)) >>> 0
  }
  return h
}

function trimNaturalSnippet(raw: string, maxLen: number): string {
  const s = raw.trim()
  if (s.length <= maxLen) return s
  const head = s.slice(0, maxLen)
  const sep = Math.max(
    head.lastIndexOf(' '),
    head.lastIndexOf('，'),
    head.lastIndexOf('、'),
    head.lastIndexOf('。')
  )
  return (sep >= 6 ? head.slice(0, sep) : head).trim()
}

function extractConcreteLeadFromClues(clues: string[], targetDateKey: string): string {
  for (const c of clues) {
    const outing = c.match(/去了外面看看：(.+)/)
    if (outing?.[1]) return `今天背著小背包去「${trimNaturalSnippet(outing[1], 18)}」晃了一圈，`
  }
  for (const c of clues) {
    const snack = c.match(/對方餵了我([^，。]+)/)
    if (snack?.[1]) return `今天吃到他遞來的${snack[1].slice(0, 12)}，嘴巴裡還留著甜甜的味道，`
  }
  for (const c of clues) {
    const chat = c.match(/這天聊到：「([^」]+)」/)
    if (chat?.[1]) {
      const topic = trimNaturalSnippet(chat[1], 18)
      const leads = [
        `今天看他提到「${topic}」的時候，心裡一直暖暖地記在心上，`,
        `想到今天他聊起「${topic}」的語氣，就想多在螢幕裡陪他一會兒，`,
        `把今天聊到的「${topic}」悄悄記進角落筆記裡，`,
        `今天聽他說起「${topic}」的時候，忍不住在旁邊默默替他打氣，`,
      ]
      return leads[hashDateSeed(targetDateKey) % leads.length]
    }
  }
  for (const c of clues) {
    const mem = c.match(/新記住關於對方的事：([^、，。]+)/)
    if (mem?.[1]) return `悄悄把「${trimNaturalSnippet(mem[1], 16)}」收進小本本裡了，`
  }
  for (const c of clues) {
    if (c.includes('下雨')) return '窗外今天一直滴答滴答下著雨，'
    if (c.includes('照片')) return '剛看到他傳來的照片盯了好一陣子，'
    if (c.includes('番茄鐘')) return '今天陪著他一起安安靜靜專注了好一陣子，'
    if (c.includes('睡眠')) return '昨晚看他睡覺的節奏，今天一整天都有偷偷掛念著，'
    if (c.includes('摸了')) return '今天被輕輕摸了頭之後，整個人都軟綿綿的，'
  }
  return ''
}

const FALLBACK_DIARY_CLOSINGS: Record<string, readonly string[]> = {
  shy: [
    '待在這個新角落還有一點不習慣，不過偷看他的時候覺得他蠻溫柔的。明天見面的時候，再多回半句好了。',
    '今天安靜窩在螢幕邊緣觀察了一陣子，好像沒有剛來的時候那麼緊張了。晚一點要記得乖乖休息喔。',
    '偶爾把小腦袋探出來聽他說話，發現其實沒有想像中那麼害羞。希望明天也能順順的。',
    '把今天聽到的聲音默默收進心裡，慢慢熟悉彼此的步調好像也不錯。',
  ],
  warming: [
    '已經慢慢摸清楚他的節奏了，只要他偶爾敲一下或摸一下頭，就覺得今天過得蠻不錯的。',
    '今天靠在角落放空的時候，忽然覺得有他在旁邊的感覺其實蠻安心的。明天也順順的吧。',
    '聽著他的日常碎片越來越順耳，有時候都還沒回話就先忍不住笑出來了。',
    '今天也在這裡好好等著他回來靠一下，明天想再聽他多講一點生活裡的小事。',
  ],
  cozy: [
    '才沒有一直在等他點開手機，只是剛好醒著而已。明天如果記得帶小點心來，我就多陪他聊一下。',
    '今天窩在老位置聽著他忙東忙西，雖然嘴上會念兩句，但其實只希望他晚上能早點躺平睡飽。',
    '這樣邊碎念邊陪著他過日子，不知不覺已經變成我最喜歡的小習慣了。',
    '今晚風好像吹得蠻舒服的，把今天的小事折好收起來，明天再繼續找他撒嬌。',
    '只要聽到他敲開門的聲音就會不小心把尾巴搖起來，真拿自己沒辦法。',
  ],
  bonded: [
    '只要知道他在旁邊過著自己的日子，就算安安靜靜不說話也覺得很踏實。明天醒來再過來靠一下吧。',
    '又一起度過了普通但很舒服的一天。偶爾看他累的時候，就會想把最暖的角落留給他。',
    '那些看起來很瑣碎的日常對話，其實每一句我都悄悄收在最裡層了，明天也要好好照顧自己喔。',
    '有他在的日子連發呆都變得很安心，晚上早點休息，明天醒來我一樣在老位置等你。',
    '把今天份的開心跟小牢騷都記進小本本裡了，明天我們再慢慢把想做的事一件件實現吧。',
  ],
}

function pickNonRepeatingClosing(
  stageId: string,
  targetDateKey: string,
  recentDiaries: string[]
): string {
  const pool = FALLBACK_DIARY_CLOSINGS[stageId] ?? FALLBACK_DIARY_CLOSINGS.bonded
  const startIdx = hashDateSeed(targetDateKey) % pool.length
  for (let offset = 0; offset < pool.length; offset++) {
    const candidate = pool[(startIdx + offset) % pool.length]
    const prefix = candidate.slice(0, 12)
    const alreadyUsed = recentDiaries.some((prev) => prev.includes(prefix))
    if (!alreadyUsed) return candidate
  }
  return pool[startIdx]
}

const LEGACY_TEMPLATE_LEAD_RE = /^今天跟他聊到「/
const FALLBACK_CLOSING_PREFIXES = Object.values(FALLBACK_DIARY_CLOSINGS)
  .flat()
  .map((s) => s.slice(0, 12))
const QUIET_SEED_PREFIXES = QUIET_DAY_SEEDS.map((s) => s.slice(0, 12))

/**
 * Identifies fallback template diaries reliably, covering legacy entries written before
 * `generatedBy: 'fallback' | 'llm'` was persisted.
 */
export function isFallbackDiaryEntry(entry: DiaryEntry): boolean {
  if (entry.generatedBy === 'fallback') return true
  if (entry.generatedBy === 'llm') return false
  const content = entry.content ?? ''
  if (LEGACY_TEMPLATE_LEAD_RE.test(content)) return true
  if (FALLBACK_CLOSING_PREFIXES.some((prefix) => content.includes(prefix))) return true
  if (!entry.modelUsed && QUIET_SEED_PREFIXES.some((prefix) => content.includes(prefix))) {
    return true
  }
  return false
}

export function generateDemoDiary(
  state: PetAppState,
  brief: { targetDateKey: string; clues: string[]; topics: string[]; recentDiaries: string[] },
  origin: 'auto' | 'manual'
): DiaryEntry {
  const stage = getBondStage(state.pet.bond)
  const topicLead = extractConcreteLeadFromClues(brief.clues, brief.targetDateKey)
  const closing = pickNonRepeatingClosing(stage.id, brief.targetDateKey, brief.recentDiaries)
  return {
    id: uid('diary'),
    dateKey: brief.targetDateKey,
    origin,
    read: origin === 'manual',
    topics: brief.topics,
    content: `${topicLead}${closing}`,
    moodEmoji: DIARY_STAGE_EMOJI[stage.id] ?? '🐾',
    stageTitle: stage.title,
    createdAt: Date.now(),
    generatedBy: 'fallback',
  }
}
