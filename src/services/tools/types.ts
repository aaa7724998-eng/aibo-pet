import type { PetAppState, PetSettings, TurnToolChip } from '../../types/pet'

export type ToolPermission = 'silent' | 'confirm'

export interface ToolParamProperty {
  type: 'string' | 'number' | 'boolean'
  description: string
  enum?: string[]
}

export interface ToolParameterSchema {
  type: 'object'
  properties: Record<string, ToolParamProperty>
  required?: string[]
}

export interface ToolActionHandlers {
  onLogWater?: (ml: number, label: string) => void
  onStartPomodoro?: (minutes: number, taskLabel: string) => void
  onAddWish?: (text: string, owner: 'aibo' | 'user') => string | void
  onCompleteWish?: (wishId: string) => void
  onAddReminderLoop?: (text: string, dueAtMs: number) => string | void
  onRefreshWeatherCity?: (city: string) => Promise<string | null>
}

export interface ToolExecutionContext {
  state: PetAppState
  settings: PetSettings
  userText: string
  nowMs: number
  handlers: ToolActionHandlers
}

export interface ToolExecutionResult {
  ok: boolean
  /** Natural first-person pet inner-state snippet (<= 55 chars, ZERO JSON or tool names) */
  sensorySnippet: string
  /** Optional subtle UI whisper chip shown under the reply bubble (supports 1-tap undo) */
  chip?: TurnToolChip
  /** Optional list of chips when a tool yields multiple quick actions (e.g. nearby navigation) */
  chips?: TurnToolChip[]
  /** Optional raw fact block (only used by web_search / nearby lookup for rich factual detail) */
  factDetail?: string
}

export interface PetToolDefinition {
  id: string
  /** Human-readable name (for telemetry / future plugin UI, never sent to Voice Cortex) */
  title: string
  /** Concise description sent ONLY to the Subconscious Executive Brain (never Voice Cortex) */
  description: string
  /** Representative Taiwanese user phrases used to compute co-vector semantic routing prototypes */
  triggerPhrases: string[]
  /** Fast zero-cost regex gate for immediate lexical scoring & offline routing */
  lexicalTrigger: RegExp
  /** Optional stricter regex that guarantees routing even without embeddings */
  strongTrigger?: RegExp
  permission: ToolPermission
  /** True for network-bound tools like web_search (allows speculative natural ack) */
  isSlow?: boolean
  parameters: ToolParameterSchema
  /**
   * Optional zero-LLM deterministic argument extractor for crystal-clear single-intent offline/fast turns.
   * Return null to let the Executive LLM decide parameters.
   */
  extractDeterministicArgs?: (userText: string, ctx: ToolExecutionContext) => Record<string, unknown> | null
  execute: (args: Record<string, unknown>, ctx: ToolExecutionContext) => Promise<ToolExecutionResult>
}

export interface RoutedToolCandidate {
  tool: PetToolDefinition
  score: number
  lexicalScore: number
  semanticScore: number
}

export interface ExecutiveOutcome {
  /** Narrative-distilled first-person sensory whisper injected into Voice Cortex (<= 95 chars) */
  sensoryNote: string
  /** Optional factual snippet (from web_search) kept separate so Voice Cortex stays natural */
  searchFact: string
  /** Subtle whisper chips attached to the assistant ChatTurn */
  chips: TurnToolChip[]
  /** IDs of tools that actually executed */
  ranTools: string[]
  /** Whether the Executive LLM sidecar was invoked on this turn */
  usedExecutiveLlm: boolean
}
