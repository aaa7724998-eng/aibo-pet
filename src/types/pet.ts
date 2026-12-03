export type ProviderId = 'gemini' | 'openai_compat'

export type ExpressionId =
  | 'default'
  | '3clever'
  | '4OAO'
  | '5QAQ'
  | '6i gi a ri'
  | '1desk'
  | '2mic'
  | '7keyboard'

export type BondStageId = 'shy' | 'warming' | 'cozy' | 'bonded'

export type SnackId = 'cookie' | 'milk' | 'daifuku'

export type WeatherCondition = 'sunny' | 'cloudy' | 'rainy' | 'storm' | 'clear_night' | 'snowy'

export type SoundscapeId = 'off' | 'rain' | 'ocean' | 'cozy'

export interface ModelOption {
  id: string
  label: string
  note: string
  freeRpd?: number
  recommended?: boolean
}

export interface ChatImage {
  id: string
  mimeType: string
  base64: string
  previewUrl: string
}

export interface PetSettings {
  provider: ProviderId
  geminiApiKey: string
  geminiModel: string
  geminiCustomModel: string
  compatBaseUrl: string
  compatApiKey: string
  compatModel: string
  temperature: number
  backgroundMemory: boolean
  live2dEnabled: boolean
  ttsEnabled: boolean
  ttsAutoSpeak: boolean
  ttsRate: number
  ttsPitch: number
  autoFallbackOn429: boolean
  theme: 'system' | 'light' | 'dark'
}

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  /** Multiple short LINE-style bubbles for a single turn */
  bubbles: string[]
  /** Optional attached photo(s) on user turns */
  images?: ChatImage[]
  createdAt: number
  isError?: boolean
  isPending?: boolean
  /** Optional subtle action note (e.g. fed a snack, petted, or looked up info) */
  actionNote?: string
}

export type MemoryTier = 'core' | 'archival'

export interface MemoryNote {
  id: string
  text: string
  createdAt: number
  source: 'auto' | 'manual'
  tier?: MemoryTier
  embedding?: number[]
  embeddingModel?: string
}

export interface WeatherSnapshot {
  city: string
  temperatureC: number
  condition: WeatherCondition
  conditionLabel: string
  emoji: string
  isDay: boolean
  precipProbPct: number
  updatedAt: number
}

export interface WeatherState {
  current: WeatherSnapshot | null
  manualCity: string
  accessoryMode: 'auto' | 'umbrella' | 'sunglasses' | 'none'
}

export interface HydrationState {
  dateKey: string
  todayMl: number
  goalMl: number
  cupsToday: number
  lastDrinkAt: number | null
}

export interface PomodoroState {
  dateKey: string
  todaySessions: number
  todayMinutes: number
  focusPresetMin: number
}

export interface PetProfile {
  name: string
  ownerName: string
  /** 0 - 160+ continuous bond score driving the 4 stages */
  bond: number
  firstMetAt: number
  lastInteractionAt: number
  totalChats: number
  totalPets: number
  totalSnacks: number
  /** Recent physical touch/care event injected once into the next turn */
  pendingTouchHint: string | null
  activeExpression: ExpressionId
}

export interface PetAppState {
  version: number
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  turns: ChatTurn[]
  weather: WeatherState
  hydration: HydrationState
  pomodoro: PomodoroState
}
