import {
  GEMINI_BASE_URL,
  getActiveModelId,
  getGeminiBackgroundChain,
  hasConfiguredKey,
} from '../../config/models'
import type { PetAppState, TurnToolChip } from '../../types/pet'
import { callLightweightText } from '../aiClient'
import { recordApiUsage } from '../usageTracker'
import { getToolById } from './builtinTools'
import { routeToolsForTurn } from './semanticRouter'
import type {
  ExecutiveOutcome,
  PetToolDefinition,
  RoutedToolCandidate,
  ToolActionHandlers,
  ToolExecutionContext,
  ToolExecutionResult,
} from './types'

interface PlannedToolCall {
  toolId: string
  args: Record<string, unknown>
}

const MAX_TOOLS_PER_TURN = 2

function toGeminiSchema(tool: PetToolDefinition) {
  const props: Record<string, Record<string, unknown>> = {}
  for (const [key, spec] of Object.entries(tool.parameters.properties)) {
    const entry: Record<string, unknown> = {
      type: spec.type.toUpperCase(),
      description: spec.description,
    }
    if (spec.enum) entry.enum = spec.enum
    props[key] = entry
  }
  return {
    name: tool.id,
    description: tool.description,
    parameters: {
      type: 'OBJECT',
      properties: props,
      ...(tool.parameters.required && tool.parameters.required.length > 0
        ? { required: tool.parameters.required }
        : {}),
    },
  }
}

async function planViaGeminiFunctionCalling(params: {
  candidates: RoutedToolCandidate[]
  ctx: ToolExecutionContext
}): Promise<PlannedToolCall[]> {
  const { candidates, ctx } = params
  const apiKey = ctx.settings.geminiApiKey.trim()
  if (!apiKey) return []

  const activeModel = getActiveModelId(ctx.settings)
  const chain = getGeminiBackgroundChain(activeModel, ctx.settings.autoFallbackOn429)
  const declarations = candidates.map((c) => toGeminiSchema(c.tool))

  const activeWishes = ctx.state.wishlist
    .filter((w) => !w.done)
    .slice(0, 6)
    .map((w) => w.text)
    .join('、')

  const systemInstruction = `你是潛意識工具判斷器。判斷使用者的這句話是否需要執行工具。
規則：
- 若只是普通閒聊、抒發情緒或開玩笑，完全不要呼叫任何工具，直接回「NONE」。
- 只有在意圖明確時才呼叫對應工具，最多呼叫 ${MAX_TOOLS_PER_TURN} 個。
- 今天時間：${new Date(ctx.nowMs).toLocaleString('zh-TW')}；目前城市：${ctx.state.weather.current?.city || ctx.state.weather.manualCity || '未知'}${activeWishes ? `；未完成願望：${activeWishes}` : ''}`

  for (let i = 0; i < chain.length; i++) {
    const model = chain[i]
    const lowerModel = model.toLowerCase()
    const body = {
      system_instruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: 'user', parts: [{ text: ctx.userText.trim().slice(0, 360) }] }],
      tools: [{ function_declarations: declarations }],
      tool_config: { function_calling_config: { mode: 'AUTO' } },
      generationConfig: {
        temperature: 0.1,
        maxOutputTokens: 220,
        ...(lowerModel.includes('gemini-2.5') ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
      },
    }
    const controller = new AbortController()
    const timer = globalThis.setTimeout(() => controller.abort(), 6500)
    try {
      const res = await fetch(
        `${GEMINI_BASE_URL}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      )
      const retryable =
        res.status === 400 ||
        res.status === 404 ||
        res.status === 429 ||
        res.status === 503 ||
        res.status === 500 ||
        res.status === 502 ||
        res.status === 504
      if (retryable && i < chain.length - 1) continue
      if (!res.ok) return []

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{
              functionCall?: { name?: string; args?: Record<string, unknown> }
            }>
          }
        }>
        usageMetadata?: {
          promptTokenCount?: number
          candidatesTokenCount?: number
          totalTokenCount?: number
        }
      }

      recordApiUsage({
        provider: 'gemini',
        model,
        usage: {
          promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
          outputTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
          totalTokens: data.usageMetadata?.totalTokenCount ?? 0,
        },
        isBackground: true,
      })

      const parts = data.candidates?.[0]?.content?.parts ?? []
      const calls: PlannedToolCall[] = []
      for (const p of parts) {
        if (p.functionCall?.name) {
          calls.push({
            toolId: p.functionCall.name,
            args: p.functionCall.args && typeof p.functionCall.args === 'object' ? p.functionCall.args : {},
          })
          if (calls.length >= MAX_TOOLS_PER_TURN) break
        }
      }
      return calls
    } catch {
      if (i < chain.length - 1) continue
      return []
    } finally {
      globalThis.clearTimeout(timer)
    }
  }
  return []
}

async function planViaLightweightJson(params: {
  candidates: RoutedToolCandidate[]
  ctx: ToolExecutionContext
}): Promise<PlannedToolCall[]> {
  const { candidates, ctx } = params
  const catalog = candidates
    .map((c) => {
      const paramNames = Object.entries(c.tool.parameters.properties)
        .map(([k, v]) => `${k}(${v.type}:${v.description})`)
        .join(', ')
      return `- ${c.tool.id}: ${c.tool.description} | 參數: ${paramNames || '無'}`
    })
    .join('\n')

  const raw = await callLightweightText({
    settings: ctx.settings,
    systemPrompt: '你是潛意識工具路由器，只輸出合法 JSON。',
    userPrompt: `判斷使用者這句話是否需要執行工具。若只是閒聊請回 {"calls":[]}。
可用工具：
${catalog}

使用者說：「${ctx.userText.trim().slice(0, 280)}」
輸出格式：{"calls":[{"toolId":"工具id","args":{}}]}`,
    temperature: 0.1,
    maxOutputTokens: 200,
    responseMimeType: 'application/json',
    isBackground: true,
  })

  const start = raw.indexOf('{')
  const end = raw.lastIndexOf('}')
  if (start === -1 || end <= start) return []
  try {
    const parsed = JSON.parse(raw.slice(start, end + 1)) as { calls?: unknown[] }
    if (!Array.isArray(parsed.calls)) return []
    const out: PlannedToolCall[] = []
    for (const item of parsed.calls) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      if (typeof rec.toolId === 'string') {
        out.push({
          toolId: rec.toolId,
          args: rec.args && typeof rec.args === 'object' ? (rec.args as Record<string, unknown>) : {},
        })
        if (out.length >= MAX_TOOLS_PER_TURN) break
      }
    }
    return out
  } catch {
    return []
  }
}

/**
 * Narrative Distillation Layer:
 * Translates raw tool execution outcomes into a single warm, first-person Taiwanese inner-state
 * whisper (<= 95 chars) with ZERO JSON, schema keys, or robotic assistant terminology.
 * The Voice Cortex only ever sees this whisper—never tool schemas or raw API outputs.
 */
export function distillToolOutcomesToSensoryNote(results: ToolExecutionResult[]): string {
  const snippets = results
    .filter((r) => r.ok && r.sensorySnippet.trim().length > 0)
    .map((r) => r.sensorySnippet.trim().replace(/[。！!]+$/, ''))
  if (snippets.length === 0) return ''
  return snippets.slice(0, 2).join('，另外').slice(0, 96)
}

/**
 * Runs the Subconscious Executive Sidecar pipeline:
 * 1. Co-Vector Semantic Router picks Top-K candidates (returns empty in <2ms for ~80% casual chat).
 * 2. Fast deterministic path handles unambiguous commands with 0 extra LLM cost;
 *    nuanced actionable turns invoke Gemini native Function Calling (flash-lite) on only Top-K tools.
 * 3. Executes up to 2 tools safely and distills their results into a natural sensory note + UI whisper chips.
 */
export async function runExecutiveSidecar(params: {
  state: PetAppState
  userText: string
  queryVector?: number[] | null
  toolFormBoosts?: Record<string, number>
  forceSearch?: boolean
  nowMs?: number
  handlers: ToolActionHandlers
  onSlowToolStart?: () => void
  onSlowToolEnd?: () => void
  /** Test seam to skip remote executive LLM planning */
  skipRemotePlanner?: boolean
}): Promise<ExecutiveOutcome> {
  const {
    state,
    userText,
    queryVector = null,
    toolFormBoosts,
    forceSearch = false,
    nowMs = Date.now(),
    handlers,
    onSlowToolStart,
    onSlowToolEnd,
    skipRemotePlanner = false,
  } = params

  const clean = userText.trim()
  if (clean.length < 2) {
    return { sensoryNote: '', searchFact: '', chips: [], ranTools: [], usedExecutiveLlm: false }
  }

  const ctx: ToolExecutionContext = {
    state,
    settings: state.settings,
    userText: clean,
    nowMs,
    handlers,
  }

  // 1. Explicit manual search button bypasses routing & planning immediately
  if (forceSearch) {
    const searchTool = getToolById('web_search')
    if (searchTool) {
      onSlowToolStart?.()
      try {
        const res = await searchTool.execute({ query: clean }, ctx)
        return {
          sensoryNote: distillToolOutcomesToSensoryNote([res]),
          searchFact: res.factDetail ?? '',
          chips: res.chip ? [res.chip] : [],
          ranTools: res.ok ? ['web_search'] : [],
          usedExecutiveLlm: false,
        }
      } finally {
        onSlowToolEnd?.()
      }
    }
  }

  // 2. Co-Vector Semantic Tool Router (0ms / 0 API for ~80% casual chat)
  const candidates = routeToolsForTurn({
    userText: clean,
    queryVector,
    toolFormBoosts,
    forceSearch: false,
    topK: 4,
  })
  if (candidates.length === 0) {
    return { sensoryNote: '', searchFact: '', chips: [], ranTools: [], usedExecutiveLlm: false }
  }

  // 3. Fast deterministic path when top candidate has strong lexical match & clean deterministic args
  let planned: PlannedToolCall[] = []
  let usedExecutiveLlm = false

  const deterministicHits: PlannedToolCall[] = []
  for (const cand of candidates) {
    if (cand.lexicalScore >= 0.68 && cand.tool.extractDeterministicArgs) {
      const detArgs = cand.tool.extractDeterministicArgs(clean, ctx)
      if (detArgs) {
        deterministicHits.push({ toolId: cand.tool.id, args: detArgs })
        if (deterministicHits.length >= MAX_TOOLS_PER_TURN) break
      }
    }
  }

  if (deterministicHits.length > 0 && (candidates[0].lexicalScore >= 0.85 || !hasConfiguredKey(state.settings) || skipRemotePlanner)) {
    planned = deterministicHits
  } else if (!skipRemotePlanner && hasConfiguredKey(state.settings)) {
    usedExecutiveLlm = true
    planned =
      state.settings.provider === 'gemini'
        ? await planViaGeminiFunctionCalling({ candidates, ctx })
        : await planViaLightweightJson({ candidates, ctx })

    // If Executive LLM failed/returned empty on a matched lexical trigger, fall back to deterministic hit
    if (planned.length === 0 && deterministicHits.length > 0 && candidates[0].lexicalScore >= 0.68) {
      planned = deterministicHits
    }
  } else if (deterministicHits.length > 0) {
    planned = deterministicHits
  }

  if (planned.length === 0) {
    return { sensoryNote: '', searchFact: '', chips: [], ranTools: [], usedExecutiveLlm }
  }

  // 4. Execute planned tools (capped at MAX_TOOLS_PER_TURN, deduplicated by toolId)
  const allowedIds = new Set(candidates.map((c) => c.tool.id))
  const seenIds = new Set<string>()
  const results: ToolExecutionResult[] = []
  const ranTools: string[] = []
  const chips: TurnToolChip[] = []
  let searchFact = ''
  let slowNotified = false

  try {
    for (const call of planned) {
      if (!allowedIds.has(call.toolId) || seenIds.has(call.toolId)) continue
      const tool = getToolById(call.toolId)
      if (!tool) continue
      seenIds.add(call.toolId)

      if (tool.isSlow && !slowNotified) {
        slowNotified = true
        onSlowToolStart?.()
      }

      const res = await tool.execute(call.args, ctx)
      if (res.ok) {
        results.push(res)
        ranTools.push(tool.id)
        if (res.chip) chips.push(res.chip)
        if (res.chips && res.chips.length > 0) chips.push(...res.chips)
        if (res.factDetail) {
          searchFact = searchFact ? `${searchFact}\n${res.factDetail}` : res.factDetail
        }
      }
    }
  } finally {
    if (slowNotified) onSlowToolEnd?.()
  }

  return {
    sensoryNote: distillToolOutcomesToSensoryNote(results),
    searchFact,
    chips,
    ranTools,
    usedExecutiveLlm,
  }
}
