import type { ChatTurn } from '../../types/pet'
import { uid } from '../../utils/id'
import { extractSearchSubject, runSearchSidecarDetailed } from '../searchSidecar'
import { formatSleepDuration } from '../sleepService'
import { fetchLiveWeather } from '../weatherService'
import {
  DIRECT_NAV_RE,
  findNearbyAndNavigateTool,
  isNearbyContextFollowUp,
  NEARBY_FOOD_OR_PLACE_RE,
} from './nearbyNavTool'
import type { PetToolDefinition, ToolExecutionResult } from './types'

const CASUAL_WEATHER_REMARK_RE =
  /要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)/

const WEATHER_QUERY_RE =
  /(?:查查|查一下|查查看|幫我看|幫我查|看一下|告訴我).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎|降雨)|(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨|降雨機率)|(?:今天|現在|明天|外面|台北|臺北|新北|桃園|台中|臺中|台南|臺南|高雄|東京|大阪|京都|首爾|香港|新加坡).*?(?:冷不冷|熱不熱|冷嗎|熱嗎)(?:[？?啊嗎呢呀喔\s]*$)/i

const META_CHAT_IGNORE_RE =
  /^(?:早安|午安|晚安|哈哈+|嗯+|好喔|好啊|謝謝|對啊|現在查|查查看|幫我查|查一下|再查|試試看|我(?:又|剛)?(?:幫你|給你)?更新了)/

/**
 * Rewrites bare deictic search follow-ups (e.g. "現在查查看吧", "幫我查一下")
 * using the topic from recent turns so web_search NEVER Googles literal "現在查查看吧".
 */
export function resolveContextualSearchQuery(
  userText: string,
  turns: ChatTurn[]
): string | null {
  const trimmed = userText.trim()
  if (!trimmed) return null
  const subject = extractSearchSubject(trimmed)
  if (subject.length >= 2) return trimmed

  const recent = [...turns]
    .filter((t) => !t.isPending && !t.isError && t.bubbles.length > 0)
    .slice(-5)
    .reverse()

  for (const turn of recent) {
    const joined = turn.bubbles.join(' ').replace(/\s+/g, ' ').trim()
    if (!joined || joined === trimmed || joined.length < 4) continue
    if (META_CHAT_IGNORE_RE.test(joined)) continue
    const candidate = extractSearchSubject(joined)
    if (candidate.length >= 3) {
      return candidate.slice(0, 48)
    }
  }
  return null
}

function clampInt(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function parseHoursFromText(text: string): number {
  const hrMatch = text.match(/(\d{1,2})\s*(?:小時|hr|h)/i)
  if (hrMatch?.[1]) return clampInt(Number(hrMatch[1]), 6, 1, 168)
  if (/明天早上|明早/.test(text)) return 14
  if (/明天/.test(text)) return 24
  if (/後天/.test(text)) return 48
  if (/大後天/.test(text)) return 72
  if (/下週|下禮拜|週末/.test(text)) return 72
  if (/今晚|晚上|晚點|待會|等一下/.test(text)) return 4
  return 24
}

const BUILTIN_TOOLS: PetToolDefinition[] = [
  findNearbyAndNavigateTool,
  {
    id: 'web_search',
    title: '即時聯網搜尋',
    description:
      '查詢最新新聞、比賽戰績、股價匯率、展覽電影、或即時百科與網路資料。若是天氣請用 get_weather_detail；找附近吃的或導航請用 find_nearby_and_navigate。閒聊不用呼叫。',
    triggerPhrases: [
      '幫我查一下最新新聞或資料',
      '今天比賽戰績或股價匯率多少',
      '這週末有什麼展覽或電影上映',
      '幫我上網搜尋這個東西',
    ],
    lexicalTrigger:
      /幫我查|查一下|查查|搜尋|google一下|上網查|幫我找一下|最新.*(新聞|比賽|戰績|股價|匯率|上映|展覽)|開到幾點/i,
    strongTrigger: /幫我查|查一下|查查|google一下|上網查|幫我找一下|搜尋一下/i,
    permission: 'silent',
    isSlow: true,
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: '要搜尋的精簡查詢關鍵字' },
      },
      required: ['query'],
    },
    extractDeterministicArgs: (text, ctx) => {
      if (
        WEATHER_QUERY_RE.test(text) ||
        NEARBY_FOOD_OR_PLACE_RE.test(text) ||
        DIRECT_NAV_RE.test(text) ||
        isNearbyContextFollowUp(text, ctx.state.turns)
      ) {
        return null
      }
      if (/幫我查|查一下|查查|google一下|上網查|幫我找一下|搜尋一下/i.test(text)) {
        const resolved = resolveContextualSearchQuery(text, ctx.state.turns)
        return resolved ? { query: resolved } : null
      }
      return null
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const rawQ = (typeof args.query === 'string' && args.query.trim()) || ctx.userText.trim()
      const q = resolveContextualSearchQuery(rawQ, ctx.state.turns)
      if (!q) return { ok: false, sensorySnippet: '' }
      const city = ctx.state.weather.current?.city || ctx.state.weather.manualCity || undefined
      const res = await runSearchSidecarDetailed(q, ctx.settings, { city, now: new Date(ctx.nowMs) })
      if (!res.text) {
        if (res.errorHint) {
          return {
            ok: true,
            sensorySnippet: '你剛試著上網查但搜尋額度暫時受限連不上，老實告訴他不要亂猜',
            chip: {
              id: uid('chip'),
              toolId: 'web_search',
              icon: '⚠️',
              label: res.groundingStatus === 429 ? 'Google 聯網額度受限（429）' : '聯網搜尋暫時失敗',
              detail: res.errorHint,
            },
          }
        }
        return { ok: false, sensorySnippet: '' }
      }
      const sourceTag =
        res.source === 'google_grounding'
          ? 'Google'
          : res.source === 'news_rss'
            ? '即時新聞'
            : '維基百科'
      return {
        ok: true,
        sensorySnippet: `你剛真的上網查了一下「${q.slice(0, 18)}」，心裡有譜了`,
        factDetail: res.text,
        chip: {
          id: uid('chip'),
          toolId: 'web_search',
          icon: '🔎',
          label: `查了「${q.slice(0, 12)}${q.length > 12 ? '…' : ''}」· ${sourceTag}`,
          detail: res.text.slice(0, 260),
        },
      }
    },
  },
  {
    id: 'log_water',
    title: '記錄喝水',
    description:
      '當使用者明確表示自己剛喝了水、補水、喝完一杯水或請你幫忙記喝水時呼叫。只是喊口渴或想喝飲料時不要呼叫。',
    triggerPhrases: [
      '我剛喝了一杯水幫我記一下',
      '剛補了500ml的水',
      '喝完一杯溫開水',
      '幫我記錄喝水300毫升',
    ],
    lexicalTrigger: /(?:剛|剛剛|已經|有|幫我記).*?(?:喝了|喝完|補了|灌了|喝水).*?(?:水|ml|毫升|杯|口)|幫我記喝水|記一下喝水/i,
    strongTrigger: /幫我記(?:一下)?喝水|記喝水|(?:剛|剛剛)(?:喝了|喝完|補了)\s*\d{2,4}\s*(?:ml|cc|毫升)?(?:的)?水/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        ml: { type: 'number', description: '喝水量（毫升，例如一小杯 200、馬克杯 300、水壺 500）' },
        label: { type: 'string', description: '簡短標籤，例如：溫開水、一杯水、水壺' },
      },
      required: ['ml'],
    },
    extractDeterministicArgs: (text) => {
      if (/(?:想喝|好渴|口渴|沒喝|忘了喝)/.test(text) && !/(?:剛喝|喝了|喝完|幫我記)/.test(text)) {
        return null
      }
      const mlMatch = text.match(/(\d{2,4})\s*(?:ml|cc|毫升)/i)
      if (mlMatch?.[1]) {
        return { ml: clampInt(Number(mlMatch[1]), 250, 50, 1500), label: '喝水' }
      }
      if (/(?:剛|剛剛)(?:喝了|喝完|補了).*?(?:水壺|大杯|一瓶)/.test(text)) {
        return { ml: 500, label: '一大杯水' }
      }
      if (/(?:剛|剛剛)(?:喝了|喝完|補了).*?(?:一杯水|杯水|溫開水|開水)|幫我記(?:一下)?喝水/.test(text)) {
        return { ml: 250, label: '一杯水' }
      }
      return null
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const ml = clampInt(args.ml, 250, 50, 1500)
      const label =
        typeof args.label === 'string' && args.label.trim() ? args.label.trim().slice(0, 12) : '一杯水'
      ctx.handlers.onLogWater?.(ml, label)
      const nextTotal = ctx.state.hydration.todayMl + ml
      const goal = ctx.state.hydration.goalMl || 2000
      const pct = Math.min(100, Math.round((nextTotal / goal) * 100))
      const progressNote =
        pct >= 100 ? '今天喝水達標了' : pct >= 50 ? '今天喝超過一半了' : `今天累積 ${nextTotal}ml`
      return {
        ok: true,
        sensorySnippet: `你剛順手幫他記了喝 ${ml}ml（${progressNote}）`,
        chip: {
          id: uid('chip'),
          toolId: 'log_water',
          icon: '💧',
          label: `+${ml}ml（今日 ${nextTotal}ml）`,
          undoAction: { kind: 'undo_water' },
        },
      }
    },
  },
  {
    id: 'start_pomodoro',
    title: '開啟專注番茄鐘',
    description:
      '當使用者明確要求開啟番茄鐘、計時專注、陪他專心讀書/工作/寫報告一段時間時呼叫。只是抱怨工作累不要呼叫。',
    triggerPhrases: [
      '幫我開一個25分鐘番茄鐘',
      '陪我專注30分鐘寫報告',
      '開始計時我要認真讀書了',
      '開個專注計時器',
    ],
    lexicalTrigger: /番茄鐘|開.*計時|計時.*(專注|工作|讀書|念書|寫|做)|陪我專注|開始專注/i,
    strongTrigger: /開(?:一個|個)?(?:\d+分鐘)?番茄鐘|陪我專注\s*\d+\s*分鐘|幫我計時\s*\d+\s*分鐘/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        minutes: { type: 'number', description: '專注分鐘數（5 到 60，預設 25）' },
        taskLabel: { type: 'string', description: '要專注的事情，12字以內，例如：寫報告、讀書' },
      },
      required: ['minutes'],
    },
    extractDeterministicArgs: (text) => {
      if (!/番茄鐘|計時|陪我專注|開始專注/.test(text)) return null
      const minMatch = text.match(/(\d{1,2})\s*(?:分鐘|分|min)/i)
      const minutes = minMatch?.[1] ? clampInt(Number(minMatch[1]), 25, 5, 60) : 25
      const taskMatch = text.match(/(?:寫|做|讀|看|趕|準備)([^，。！!？?\s]{1,10})/)
      const taskLabel = taskMatch ? taskMatch[0].slice(0, 12) : '專注時光'
      return { minutes, taskLabel }
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const minutes = clampInt(args.minutes, ctx.state.pomodoro.focusPresetMin || 25, 5, 60)
      const taskLabel =
        typeof args.taskLabel === 'string' && args.taskLabel.trim()
          ? args.taskLabel.trim().slice(0, 14)
          : '專注時光'
      ctx.handlers.onStartPomodoro?.(minutes, taskLabel)
      return {
        ok: true,
        sensorySnippet: `你剛幫他按下 ${minutes} 分鐘專注計時（${taskLabel}），準備安靜陪他`,
        chip: {
          id: uid('chip'),
          toolId: 'start_pomodoro',
          icon: '⏱️',
          label: `專注 ${minutes} 分鐘 · ${taskLabel}`,
          undoAction: { kind: 'reset_pomodoro' },
        },
      }
    },
  },
  {
    id: 'add_wish',
    title: '放進願望瓶',
    description:
      '當使用者明確想把某件事加入願望瓶、待辦目標或想一起完成的清單時呼叫。',
    triggerPhrases: [
      '幫我放進願望瓶',
      '加入願望清單之後去日本看雪',
      '記一個目標今年要學會游泳',
    ],
    lexicalTrigger: /願望瓶|願望清單|加入願望|放進願望|列進清單|記一個目標|記進願望/i,
    strongTrigger: /(?:放進|加入|記進|寫進)願望(?:瓶|清單)/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '願望內容，簡短一句（30字以內）' },
        owner: { type: 'string', description: 'user（使用者的目標）或 aibo（想跟小寵物一起）', enum: ['user', 'aibo'] },
      },
      required: ['text'],
    },
    extractDeterministicArgs: (text) => {
      const m = text.match(/(?:把|將)?「?([^「」\n，。！？]{2,26})」?(?:放進|加入|記進|寫進)願望/)
      if (m?.[1]) {
        const clean = m[1].replace(/^(?:幫我|請幫我|我想)/, '').trim()
        if (clean.length >= 2) {
          return { text: clean, owner: /一起/.test(text) ? 'aibo' : 'user' }
        }
      }
      const m2 = text.match(/(?:放進|加入|記進|寫進)願望(?:瓶|清單)[：:\s]*([^，。！？]{2,26})/)
      if (m2?.[1]) {
        return { text: m2[1].trim(), owner: /一起/.test(text) ? 'aibo' : 'user' }
      }
      return null
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const wishText = typeof args.text === 'string' ? args.text.trim().slice(0, 40) : ''
      if (!wishText) return { ok: false, sensorySnippet: '' }
      const owner: 'aibo' | 'user' = args.owner === 'aibo' ? 'aibo' : 'user'
      const createdId = ctx.handlers.onAddWish?.(wishText, owner)
      return {
        ok: true,
        sensorySnippet: `你剛把「${wishText}」偷偷折好放進願望瓶裡了`,
        chip: {
          id: uid('chip'),
          toolId: 'add_wish',
          icon: '🌠',
          label: `放進願望瓶：${wishText.slice(0, 16)}`,
          undoAction:
            typeof createdId === 'string'
              ? { kind: 'delete_wish', targetId: createdId }
              : undefined,
        },
      }
    },
  },
  {
    id: 'complete_wish',
    title: '完成願望',
    description: '當使用者說自己實現了願望瓶裡的某個目標或願望時呼叫。',
    triggerPhrases: ['我完成那個願望了', '幫我把願望打勾', '願望實現了'],
    lexicalTrigger: /願望.*(實現|完成|達成|打勾)|完成.*願望|把願望.*勾/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        keyword: { type: 'string', description: '願望裡的關鍵字' },
      },
      required: ['keyword'],
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const active = ctx.state.wishlist.filter((w) => !w.done)
      if (active.length === 0) return { ok: false, sensorySnippet: '' }
      const kw = typeof args.keyword === 'string' ? args.keyword.trim() : ''
      const target =
        (kw && active.find((w) => w.text.includes(kw) || kw.includes(w.text.slice(0, 4)))) ||
        (active.length === 1 ? active[0] : null)
      if (!target) return { ok: false, sensorySnippet: '' }
      ctx.handlers.onCompleteWish?.(target.id)
      return {
        ok: true,
        sensorySnippet: `你開心地把願望瓶裡的「${target.text}」打勾實現了`,
        chip: {
          id: uid('chip'),
          toolId: 'complete_wish',
          icon: '✨',
          label: `實現願望：${target.text.slice(0, 16)}`,
          undoAction: { kind: 'uncomplete_wish', targetId: target.id },
        },
      }
    },
  },
  {
    id: 'query_life_history',
    title: '回顧生活與手帳紀錄',
    description:
      '查詢使用者的睡眠趨勢、今日喝水與專注進度、過去的小手帳日記或外出明信片紀錄。',
    triggerPhrases: [
      '我這週睡得怎麼樣',
      '我今天喝了多少水專注多久',
      '你之前手帳寫了什麼',
      '我們上次去哪裡散步拍明信片',
    ],
    lexicalTrigger:
      /(?:我|今天|這週|最近).*(?:睡得怎麼樣|睡了多久|睡眠紀錄|喝了多少水|喝水進度|專注多久|幾顆番茄)|(?:之前|上次|昨天).*(?:手帳|日記|明信片|去哪裡散步|寫了什麼)/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          description: '查詢範圍：sleep / care / diary / outing / all',
          enum: ['sleep', 'care', 'diary', 'outing', 'all'],
        },
      },
    },
    extractDeterministicArgs: (text) => {
      if (/睡得怎麼樣|睡了多久|睡眠紀錄/.test(text)) return { domain: 'sleep' }
      if (/喝了多少水|喝水進度|專注多久|幾顆番茄/.test(text)) return { domain: 'care' }
      if (/手帳|日記/.test(text) && /之前|上次|昨天|最近|寫了/.test(text)) return { domain: 'diary' }
      if (/明信片|上次去哪|去過哪/.test(text)) return { domain: 'outing' }
      return null
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const domain = typeof args.domain === 'string' ? args.domain : 'all'
      const parts: string[] = []

      if (domain === 'sleep' || domain === 'all') {
        const recent = ctx.state.sleep.sessions.slice(0, 5)
        if (recent.length > 0) {
          const avgMin = Math.round(
            recent.reduce((s, r) => s + r.durationMin, 0) / recent.length
          )
          const last = recent[0]
          parts.push(
            `最近 ${recent.length} 晚平均睡 ${formatSleepDuration(avgMin)}，上次睡了 ${formatSleepDuration(last.durationMin)}（${last.score}分）`
          )
        } else {
          parts.push('目前還沒有記錄到睡眠紀錄')
        }
      }

      if (domain === 'care' || domain === 'all') {
        parts.push(
          `今天喝了 ${ctx.state.hydration.todayMl}/${ctx.state.hydration.goalMl}ml，專注了 ${ctx.state.pomodoro.todaySessions} 次共 ${ctx.state.pomodoro.todayMinutes} 分鐘`
        )
      }

      if (domain === 'diary' || domain === 'all') {
        const latest = ctx.state.diary[0]
        if (latest) {
          parts.push(
            `最近一篇手帳（${latest.dateKey ?? '前幾天'}）寫了：${latest.content.slice(0, 48)}`
          )
        }
      }

      if (domain === 'outing' || domain === 'all') {
        const cards = ctx.state.outing.postcards.slice(0, 3)
        if (cards.length > 0) {
          parts.push(`最近去過：${cards.map((c) => c.placeLabel).join('、')}`)
        }
      }

      const joined = parts.join('；').slice(0, 120)
      if (!joined) return { ok: false, sensorySnippet: '' }
      return {
        ok: true,
        sensorySnippet: `你剛翻了一下小本本想起：${joined.slice(0, 72)}`,
        chip: {
          id: uid('chip'),
          toolId: 'query_life_history',
          icon: '📔',
          label: '翻了翻小本本紀錄',
          detail: joined,
        },
      }
    },
  },
  {
    id: 'set_reminder_loop',
    title: '記下貼心懸念提醒',
    description:
      '當使用者明確要求之後提醒某件事、或請你改天問他某件事的結果時，在海馬迴建立一個帶到期時間的懸念節點。',
    triggerPhrases: [
      '明天提醒我帶雨傘',
      '週五晚上記得問我面試結果',
      '晚點提醒我吃藥',
    ],
    lexicalTrigger: /提醒我|記得問我|晚點叫我|幫我記著.*(?:明天|後天|晚上|下週|週)/i,
    strongTrigger: /(?:明天|後天|晚點|待會|週[一二三四五六日]|下週).*?(?:提醒我|記得問我|叫我)/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要惦記提醒的事（20字以內）' },
        inHours: { type: 'number', description: '距離現在幾小時後提醒（1 到 168）' },
      },
      required: ['text'],
    },
    extractDeterministicArgs: (text) => {
      const m = text.match(/(?:提醒我|記得問我|叫我)([^，。！？]{2,22})/)
      if (!m?.[1]) return null
      return {
        text: m[1].trim(),
        inHours: parseHoursFromText(text),
      }
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const text = typeof args.text === 'string' ? args.text.trim().slice(0, 30) : ''
      if (!text) return { ok: false, sensorySnippet: '' }
      const hrs = clampInt(args.inHours, parseHoursFromText(ctx.userText), 1, 168)
      const dueAt = ctx.nowMs + hrs * 3_600_000
      const createdId = ctx.handlers.onAddReminderLoop?.(text, dueAt)
      const timeLabel = hrs <= 12 ? `${hrs} 小時後` : `${Math.round(hrs / 24)} 天後`
      return {
        ok: true,
        sensorySnippet: `你把「${text}」記在心裡了，大概 ${timeLabel}會順口提醒他`,
        chip: {
          id: uid('chip'),
          toolId: 'set_reminder_loop',
          icon: '🔔',
          label: `記下提醒：${text.slice(0, 14)}（${timeLabel}）`,
          undoAction:
            typeof createdId === 'string'
              ? { kind: 'delete_memory', targetId: createdId }
              : undefined,
        },
      }
    },
  },
  {
    id: 'get_weather_detail',
    title: '查詢目前或指定城市即時天氣',
    description: '查詢使用者所在地或特定城市此刻的氣溫、體感、降雨機率（例如目前位置、東京、高雄、台北）。',
    triggerPhrases: ['今天天氣怎麼樣', '東京現在幾度會不會下雨', '幫我看高雄天氣怎樣', '台南今天熱不熱'],
    lexicalTrigger:
      /^(?!.*(?:要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)))(?:(?:查查|查一下|查查看|幫我看|幫我查|看一下|告訴我).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎)|.*(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨|降雨機率)|(?:今天|現在|明天|外面|[\u4e00-\u9fff]{2,4}).*?(?:冷不冷|熱不熱|冷嗎|熱嗎)[？?啊嗎呢呀喔\s]*$)/i,
    strongTrigger:
      /^(?!.*(?:要冷不冷|要熱不熱|不冷不熱|天氣(?:真好|超好|好怪|好棒|好舒服|不錯|好爛|好差|很怪|太怪)))(?:(?:查查|查一下|查查看|幫我看|幫我查).*(?:天氣|氣溫|幾度|會不會下雨|會下雨嗎)|.*(?:天氣(?:怎麼樣|怎樣|如何|好不好)|幾度|氣溫|會不會下雨|會下雨嗎|下不下雨)|.*?(?:冷不冷|熱不熱)[？?啊嗎呢呀喔\s]*$)/i,
    permission: 'silent',
    isSlow: true,
    parameters: {
      type: 'object',
      properties: {
        city: { type: 'string', description: '城市名稱，留空代表使用者目前所在地' },
      },
    },
    extractDeterministicArgs: (text, ctx) => {
      if (CASUAL_WEATHER_REMARK_RE.test(text) || !WEATHER_QUERY_RE.test(text)) return null
      const cityMatch = text.match(
        /(台北|臺北|新北|基隆|桃園|新竹|苗栗|台中|臺中|彰化|南投|雲林|嘉義|台南|臺南|高雄|屏東|宜蘭|花蓮|台東|臺東|澎湖|金門|馬祖|東京|大阪|京都|首爾|香港|新加坡)/
      )
      if (cityMatch?.[1]) return { city: cityMatch[1] }
      const currentCity = ctx.state.weather.current?.city || ctx.state.weather.manualCity || ''
      return { city: currentCity || 'LOCAL' }
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const requested = typeof args.city === 'string' ? args.city.trim().slice(0, 20) : ''
      const currentSnap = ctx.state.weather.current
      const isLocalRequest =
        !requested ||
        requested === 'LOCAL' ||
        (currentSnap?.city && requested === currentSnap.city)

      // Reuse fresh GPS weather snapshot (< 30 min old) for instant, accurate local replies
      if (isLocalRequest && currentSnap && ctx.nowMs - currentSnap.updatedAt < 30 * 60_000) {
        const feels =
          typeof currentSnap.apparentC === 'number'
            ? `、體感 ${Math.round(currentSnap.apparentC)}°C`
            : ''
        const summary = `${currentSnap.conditionLabel} ${Math.round(currentSnap.temperatureC)}°C${feels}（降雨機率 ${currentSnap.precipProbPct}%）`
        return {
          ok: true,
          sensorySnippet: `你剛看了眼 ${currentSnap.city} 即時天氣：${summary}`,
          factDetail: `${currentSnap.city} 即時天氣：${summary}`,
          chip: {
            id: uid('chip'),
            toolId: 'get_weather_detail',
            icon: currentSnap.emoji || '🌤️',
            label: `${currentSnap.city} ${Math.round(currentSnap.temperatureC)}°C · ${currentSnap.conditionLabel}`,
            detail: summary,
          },
        }
      }

      const city = isLocalRequest
        ? currentSnap?.city || ctx.state.weather.manualCity || ''
        : requested
      if (city && ctx.handlers.onRefreshWeatherCity) {
        const summary = await ctx.handlers.onRefreshWeatherCity(city)
        if (summary) {
          return {
            ok: true,
            sensorySnippet: `你剛探頭看了一下 ${city} 天氣：${summary}`,
            factDetail: `${city} 天氣：${summary}`,
            chip: {
              id: uid('chip'),
              toolId: 'get_weather_detail',
              icon: '🌤️',
              label: `${city}：${summary.slice(0, 22)}`,
              detail: summary,
            },
          }
        }
      }
      const snap = await fetchLiveWeather(city ? { manualCity: city } : undefined).catch(() => null)
      if (!snap) return { ok: false, sensorySnippet: '' }
      const summary = `${snap.conditionLabel} ${Math.round(snap.temperatureC)}°C（降雨 ${snap.precipProbPct}%）`
      return {
        ok: true,
        sensorySnippet: `你剛查了一下 ${snap.city} 天氣：${summary}`,
        factDetail: `${snap.city} 即時天氣：${summary}`,
        chip: {
          id: uid('chip'),
          toolId: 'get_weather_detail',
          icon: snap.emoji || '🌤️',
          label: `${snap.city} ${Math.round(snap.temperatureC)}°C · ${snap.conditionLabel}`,
          detail: summary,
        },
      }
    },
  },
]

// Extensible runtime tool registry (Phase 3 plugin hook for future Android/MCP tools)
const customTools = new Map<string, PetToolDefinition>()

export function registerCustomTool(tool: PetToolDefinition): void {
  customTools.set(tool.id, tool)
}

export function unregisterCustomTool(toolId: string): boolean {
  return customTools.delete(toolId)
}

export function listRegisteredTools(): PetToolDefinition[] {
  const merged = new Map<string, PetToolDefinition>()
  for (const t of BUILTIN_TOOLS) merged.set(t.id, t)
  for (const [id, t] of customTools.entries()) merged.set(id, t)
  return Array.from(merged.values())
}

export function getToolById(toolId: string): PetToolDefinition | undefined {
  return customTools.get(toolId) ?? BUILTIN_TOOLS.find((t) => t.id === toolId)
}

export function clearCustomToolsForTests(): void {
  customTools.clear()
}
