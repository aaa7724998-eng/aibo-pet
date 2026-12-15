import { uid } from '../../utils/id'
import { resolveContextualSearchQuery, weatherDetailTool, webSearchTool } from './infoTools'
import { executeLifeHistoryQuery } from './lifeHistoryHelper'
import { findNearbyAndNavigateTool } from './nearbyNavTool'
import type { PetToolDefinition, ToolExecutionResult } from './types'

export { resolveContextualSearchQuery }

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

const ARCHIVE_HISTORY_QUERY_RE =
  /(?:以前|之前|剛認識|過去).*(?:聊過什麼|聊天紀錄|對話紀錄|說過什麼)|(?:第一句話|第一天.*(?:說話|聊天|對話|認識|見面|講話|哪天)|第一次(?:聊天|對話|認識|見面|說話|講話)|最早.*(?:聊天|對話|記憶|紀錄|說話|認識|聊)|(?:什麼時候|哪一?天).*(?:認識|第一次|開始聊|第一天)|剛認識那天)/i

const BUILTIN_TOOLS: PetToolDefinition[] = [
  findNearbyAndNavigateTool,
  webSearchTool,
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
    description: '當使用者明確想把某件事加入願望瓶、待辦目標或想一起完成的清單時呼叫。',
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
            typeof createdId === 'string' ? { kind: 'delete_wish', targetId: createdId } : undefined,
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
      '查詢使用者的睡眠趨勢、今日喝水與專注進度、過去的小手帳日記、外出明信片或早期歸檔對話紀錄。',
    triggerPhrases: [
      '我這週睡得怎麼樣',
      '我今天喝了多少水專注多久',
      '你之前手帳寫了什麼',
      '我們上次去哪裡散步拍明信片',
      '我們以前剛認識的時候聊過什麼',
      '我對你說的第一句話是什麼時候講了什麼',
      '我們什麼時候認識的',
      '最早聊天的那段記憶',
      '第一天說話是哪天',
    ],
    lexicalTrigger: new RegExp(
      `(?:(?:我|今天|這週|最近).*(?:睡得怎麼樣|睡了多久|睡眠紀錄|喝了多少水|喝水進度|專注多久|幾顆番茄))|(?:(?:之前|上次|昨天).*(?:手帳|日記|明信片|去哪裡散步|寫了什麼))|(?:${ARCHIVE_HISTORY_QUERY_RE.source})`,
      'i'
    ),
    strongTrigger: new RegExp(
      `(?:睡得怎麼樣|睡了多久|睡眠紀錄|喝了多少水|喝水進度|專注多久|幾顆番茄)|(?:(?:之前|上次|昨天|最近|寫了).*(?:手帳|日記)|(?:手帳|日記).*(?:之前|上次|昨天|最近|寫了))|(?:明信片|上次去哪|去過哪)|(?:${ARCHIVE_HISTORY_QUERY_RE.source})`,
      'i'
    ),
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        domain: {
          type: 'string',
          description: '查詢範圍：sleep / care / diary / outing / archive / all',
          enum: ['sleep', 'care', 'diary', 'outing', 'archive', 'all'],
        },
      },
    },
    extractDeterministicArgs: (text) => {
      if (/睡得怎麼樣|睡了多久|睡眠紀錄/.test(text)) return { domain: 'sleep' }
      if (/喝了多少水|喝水進度|專注多久|幾顆番茄/.test(text)) return { domain: 'care' }
      if (/手帳|日記/.test(text) && /之前|上次|昨天|最近|寫了/.test(text)) return { domain: 'diary' }
      if (/明信片|上次去哪|去過哪/.test(text)) return { domain: 'outing' }
      if (ARCHIVE_HISTORY_QUERY_RE.test(text)) {
        return { domain: 'archive' }
      }
      return null
    },
    execute: async (args, ctx) => executeLifeHistoryQuery(args, ctx),
  },
  {
    id: 'set_reminder_loop',
    title: '記下貼心懸念提醒',
    description: '當使用者請你明天或晚點記得問他、提醒他某件待辦或重要事情時呼叫。',
    triggerPhrases: ['明天提醒我帶傘', '晚上記得問我報告寫完沒', '後天有個面試幫我記著'],
    lexicalTrigger: /提醒我|記得問我|晚點叫我|幫我記著.*(?:明天|後天|晚上|下週|週)/i,
    strongTrigger: /(?:明天|後天|晚點|待會|週[一二三四五六日]|下週).*?(?:提醒我|記得問我|叫我)/i,
    permission: 'silent',
    parameters: {
      type: 'object',
      properties: {
        topic: { type: 'string', description: '要提醒的事情，16字以內，例如：去開會、喝水、交報告' },
        hoursLater: { type: 'number', description: '大約幾小時後提醒（預設 24）' },
      },
      required: ['topic'],
    },
    extractDeterministicArgs: (text) => {
      if (!/提醒我|記得問我|晚點叫我/.test(text)) return null
      const cleaned = text
        .replace(/^(?:明天|後天|大後天|今晚|晚上|晚點|待會|下週|等一下|請幫我|幫我)+/g, '')
        .replace(/(?:記得)?(?:提醒我|記得問我|叫我)/g, '')
        .replace(/[！!？?。.…\s]+$/g, '')
        .trim()
      if (cleaned.length < 2) return null
      return { topic: cleaned.slice(0, 18), hoursLater: parseHoursFromText(text) }
    },
    execute: async (args, ctx): Promise<ToolExecutionResult> => {
      const topic = typeof args.topic === 'string' ? args.topic.trim().slice(0, 22) : ''
      if (!topic) return { ok: false, sensorySnippet: '' }
      const hours = clampInt(args.hoursLater, 24, 1, 168)
      const dueAtMs = ctx.nowMs + hours * 3_600_000
      const createdId = ctx.handlers.onAddReminderLoop?.(topic, dueAtMs)
      return {
        ok: true,
        sensorySnippet: `你剛在心裡記了一筆「${topic}」，約 ${hours} 小時後會自然問他一下`,
        chip: {
          id: uid('chip'),
          toolId: 'set_reminder_loop',
          icon: '🔔',
          label: `記著提醒：${topic.slice(0, 14)}`,
          undoAction:
            typeof createdId === 'string' ? { kind: 'delete_memory', targetId: createdId } : undefined,
        },
      }
    },
  },
  weatherDetailTool,
]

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
