import type { ExpressionId, ModelOption, PetSettings, SnackId } from '../types/pet'

export const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com'

export const GEMINI_MODELS: ModelOption[] = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash',
    note: '推薦・免費額度內中文語感最自然，不易出現制式翻譯腔',
    recommended: true,
  },
  {
    id: 'gemini-2.5-flash-lite',
    label: 'Gemini 2.5 Flash-Lite',
    note: '省額度高配額（500 次/日）・回應極快',
  },
  {
    id: 'gemma-4-26b-a4b-it',
    label: 'Gemma 4 26B (MoE)',
    note: '超高免費配額・自動切換相容格式',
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
  theme: 'system',
}

export function getActiveModelId(settings: PetSettings): string {
  if (settings.provider === 'gemini') {
    return settings.geminiCustomModel.trim() || settings.geminiModel
  }
  return settings.compatModel.trim() || 'deepseek-chat'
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
