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

export interface ModelOption {
  id: string
  label: string
  note: string
  recommended?: boolean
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
  theme: 'system' | 'light' | 'dark'
}

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  /** Multiple short LINE-style bubbles for a single turn */
  bubbles: string[]
  createdAt: number
  isError?: boolean
  isPending?: boolean
  /** Optional subtle action note (e.g. fed a snack or petted) */
  actionNote?: string
}

export interface MemoryNote {
  id: string
  text: string
  createdAt: number
  source: 'auto' | 'manual'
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
  /** Recent physical touch/snack event injected once into the next turn */
  pendingTouchHint: string | null
  activeExpression: ExpressionId
}

export interface PetAppState {
  version: number
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  turns: ChatTurn[]
}
