import type { ExpressionId, ModelOption, PetSettings, SnackId } from '../types/pet'

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com'

const DEPRECATED_GEMINI_MODELS: Record<string, string> = {
  'gemini-2.5-flash-lite': 'gemini-3.5-flash-lite',
}

export function normalizeGeminiModelId(model: string): string {
  const clean = model.trim()
  return DEPRECATED_GEMINI_MODELS[clean] ?? clean
}

export const GEMINI_MODELS: ModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    note: '推薦・免費 250 次/日，中文語感最自然且支援看圖',
    freeRpd: 250,
    recommended: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    note: '省額度高配額（500 次/日）・回應極快且支援看圖',
    freeRpd: 500,
  },
  {
    id: 'gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B (MoE)',
    note: '超高免費配額（14,400 次/日）・自動相容格式',
    freeRpd: 14400,
  },
]

export const DEFAULT_SETTINGS: PetSettings = {
  provider: 'gemini',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  geminiCustomModel: '',
  compatBaseUrl: 'https://api.deepseek.com/v1',
  compatApiKey: '',
  compatModel: 'deepseek-chat',
  temperature: 0.85,
  backgroundMemory: true,
  live2dEnabled: true,
  ttsEnabled: true,
  ttsAutoSpeak: false,
  ttsRate: 1.04,
  ttsPitch: 1.1,
  autoFallbackOn429: true,
  notificationsEnabled: true,
  autoDiaryEnabled: true,
  theme: 'system',
  lifeRhythm: 'standard',
  shiftDutyState: 'auto',
  developerMode: false,
}

export function getActiveModelId(settings: PetSettings): string {
  if (settings.provider === 'gemini') {
    return normalizeGeminiModelId(settings.geminiCustomModel.trim() || settings.geminiModel)
  }
  return settings.compatModel.trim() || 'deepseek-chat'
}

export function getGeminiFallbackChain(primaryModel: string, allowFallback: boolean): string[] {
  const normalized = normalizeGeminiModelId(primaryModel)
  if (!allowFallback) return [normalized]
  const order = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemma-4-26b-a4b-it']
  return Array.from(new Set([normalized, ...order]))
}

/**
 * Fallback chain for silent background tasks (memory observer, auto-diary, outing captions).
 * When the user's primary model is `gemini-2.5-flash` (250 RPD), starts with `gemini-3.5-flash-lite`
 * (500 RPD) so background tasks never cut the main chat's free-tier quota in half.
 */
export function getGeminiBackgroundChain(primaryModel: string, allowFallback: boolean): string[] {
  const normalized = normalizeGeminiModelId(primaryModel)
  if (!allowFallback) return [normalized]
  if (normalized === 'gemini-2.5-flash') {
    return ['gemini-3.5-flash-lite', 'gemma-4-26b-a4b-it', 'gemini-2.5-flash']
  }
  const order = ['gemini-3.5-flash-lite', 'gemma-4-26b-a4b-it', 'gemini-2.5-flash']
  return Array.from(new Set([normalized, ...order]))
}

export function hasConfiguredKey(settings: PetSettings): boolean {
  if (settings.provider === 'gemini') {
    return settings.geminiApiKey.trim().length > 0
  }
  return settings.compatApiKey.trim().length > 0
}

export interface SnackItem {
  id: SnackId
  label: string
  emoji: string
  bondGain: number
}

export const SNACKS: SnackItem[] = [
  { id: 'cookie', label: '奶油餅乾', emoji: '🍪', bondGain: 2 },
  { id: 'milk', label: '溫牛奶', emoji: '🥛', bondGain: 2 },
  { id: 'daifuku', label: '草莓大福', emoji: '🍓', bondGain: 3 },
]

export const VALID_EXPRESSIONS: ExpressionId[] = [
  'default',
  '3clever',
  '4OAO',
  '5QAQ',
  '6i gi a ri',
  '1desk',
  '2mic',
  '7keyboard',
]
