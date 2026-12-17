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

export type SoundscapeId = 'off' | 'rain' | 'ocean' | 'cozy' | 'fireplace'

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

export type LifeRhythmMode = 'standard' | 'shift_standby' | 'night_owl'
export type ShiftDutyState = 'auto' | 'on_duty' | 'off_duty'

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
  notificationsEnabled: boolean
  autoDiaryEnabled: boolean
  theme: 'system' | 'light' | 'dark'
  lifeRhythm?: LifeRhythmMode
  shiftDutyState?: ShiftDutyState
  /** Shows engineering/debug controls (Resonance metrics, QLoRA marks, Prompt viewer, rebuild buttons) */
  developerMode?: boolean
}

export interface TurnToolNavAction {
  destination: string
  label?: string
  lat?: number
  lon?: number
  mode?: 'driving' | 'walking' | 'two_wheeler'
}

export interface TurnToolChip {
  id: string
  toolId: string
  icon: string
  label: string
  detail?: string
  navAction?: TurnToolNavAction
  undoAction?: {
    kind: 'undo_water' | 'delete_wish' | 'uncomplete_wish' | 'reset_pomodoro' | 'delete_memory'
    targetId?: string
  }
  undone?: boolean
}

export interface ChatTurn {
  id: string
  role: 'user' | 'assistant'
  /** Multiple short LINE-style bubbles for a single turn */
  bubbles: string[]
  /** Optional attached photo(s) on user turns */
  images?: ChatImage[]
  /** Concise <= 24 char background visual summary kept after base64 drops from context */
  imageCaption?: string
  createdAt: number
  isError?: boolean
  isPending?: boolean
  /** Starred by user as a favorite natural voice cadence for organic voice learning */
  liked?: boolean
  /** Marked by user as "needs refinement" for the optional fine-tuning dataset export */
  needsFix?: boolean
  /** Optional subtle action note (e.g. fed a snack, petted, or looked up info) */
  actionNote?: string
  /** Subtle whisper chips for silent actions executed by the subconscious executive brain */
  toolChips?: TurnToolChip[]
  /** True when Aibo initiated this topic autonomously from her Resonance Field */
  isProactive?: boolean
}

export type MemoryTier = 'core' | 'archival'
export type MemoryKind = 'profile' | 'episode'
export type MemorySubject = 'owner' | 'pet'

export type MemoryCategory = 'identity' | 'preference' | 'habit' | 'goal' | 'event' | 'dislike'

export type MemoryRelationKind = 'related' | 'causal' | 'supersedes' | 'cross_modal'

export interface MemoryLink {
  targetId: string
  relation: MemoryRelationKind
  /** 0..1 associative strength */
  weight: number
  /** Optional short connective phrase, e.g. "加班後容易頭痛" */
  note?: string
  updatedAt?: number
}

export interface MemoryNote {
  id: string
  text: string
  createdAt: number
  source: 'auto' | 'manual'
  /** Whose words/facts this memory belongs to: 'owner' (user's words, default) or 'pet' (Aibo's words) */
  subject?: MemorySubject
  tier?: MemoryTier
  kind?: MemoryKind
  category?: MemoryCategory
  lastMentionedAt?: number
  mentionCount?: number
  embedding?: number[]
  embeddingModel?: string
  /** Extracted key concepts/entities for multi-hop association (<= 5) */
  entities?: string[]
  /** Associative edges connecting related/causal/superseded memories */
  links?: MemoryLink[]
  /** If superseded by a newer memory (e.g. job change), auto-demoted during recall */
  supersededById?: string
  /** Optional follow-up timestamp for an unresolved future/ongoing event ("週四簡報") */
  openLoopDueAt?: number
  /** Timestamp when this open loop was naturally followed up or closed */
  openLoopResolvedAt?: number
  /** Hebbian cluster reinforcement count (pure-math memory engine) */
  reinforcements?: number
  /** Ebbinghaus retention stability in days (grows with reinforcements) */
  stabilityDays?: number
  /** Last timestamp this memory cluster was observed or reinforced */
  lastSeenAt?: number
  /** Mathematical salience score (0..1) computed from TF-IDF + self-reference */
  salience?: number
}

export interface WeatherSnapshot {
  city: string
  temperatureC: number
  apparentC?: number
  humidityPct?: number
  condition: WeatherCondition
  conditionLabel: string
  emoji: string
  isDay: boolean
  precipProbPct: number
  source?: 'gps' | 'ip' | 'manual'
  updatedAt: number
}

export interface WeatherState {
  current: WeatherSnapshot | null
  manualCity: string
  accessoryMode: 'auto' | 'umbrella' | 'sunglasses' | 'none'
}

export interface HydrationLogEntry {
  id: string
  ml: number
  label: string
  timestamp: number
}

export interface HydrationState {
  dateKey: string
  todayMl: number
  goalMl: number
  cupsToday: number
  lastDrinkAt: number | null
  logs?: HydrationLogEntry[]
  history?: Record<string, number>
  streakDays?: number
  lastGoalDate?: string
}

export interface PomodoroLogEntry {
  id: string
  label: string
  minutes: number
  completedAt: number
}

export interface PomodoroState {
  dateKey: string
  todaySessions: number
  todayMinutes: number
  focusPresetMin: number
  breakPresetMin?: number
  streakDays?: number
  lastActiveDate?: string
  logs?: PomodoroLogEntry[]
}

export type SleepTrackingQuality = 'wearable_stages' | 'actigraphy' | 'duration_only'

export interface SleepSession {
  id: string
  startTimeMs: number
  endTimeMs: number
  durationMin: number
  deepMin?: number
  remMin?: number
  lightMin?: number
  awakeMin?: number
  score: number
  source: 'companion' | 'manual' | 'health_connect'
  sourceLabel?: string
  trackingQuality?: SleepTrackingQuality
}

export interface SleepState {
  isSleeping: boolean
  sleepStartedAt: number | null
  sessions: SleepSession[]
  /** Timestamp of the most recent sleep memory consolidation pass */
  lastConsolidatedAt?: number
}

export interface WishItem {
  id: string
  text: string
  owner: 'aibo' | 'user'
  done: boolean
  createdAt: number
  completedAt?: number
  proactiveMentionCount?: number
  lastProactiveMentionAt?: number
  origin?: 'seed' | 'manual' | 'organic'
}

export interface DailyActivityLog {
  dateKey: string
  chatCount: number
  photosShared: number
  petsToday: number
  overlayPetsToday: number
  snacksToday: SnackId[]
  overlaySnacksToday: number
  stageUpTo?: number
  bondEarnedToday?: number
  weatherSummary?: string
  outingsToday?: string[]
  wishesDoneToday?: string[]
  openedAt?: number
}

export type PoiCategory =
  | 'park'
  | 'cafe'
  | 'culture'
  | 'water'
  | 'mountain'
  | 'station'
  | 'heritage'
  | 'market'

export interface SouvenirItem {
  id: string
  emoji: string
  name: string
  spotName: string
  obtainedAt: number
}

export interface PostcardItem {
  id: string
  kind: 'photo_outing' | 'solo_trip'
  spotId?: string
  placeLabel: string
  weatherLabel: string
  caption: string
  imageDataUrl: string
  souvenir?: SouvenirItem
  createdAt: number
  read?: boolean
  isRealGps?: boolean
  distanceLabel?: string
  destLat?: number
  destLon?: number
}

export interface ActiveTrip {
  id: string
  spotId: string
  spotName: string
  regionLabel: string
  snackId: SnackId
  startedAt: number
  returnAt: number
  isRealGps?: boolean
  poiCategory?: PoiCategory
  distanceMeters?: number
  compassDir?: string
  destLat?: number
  destLon?: number
}

export interface OutingState {
  activeTrip: ActiveTrip | null
  postcards: PostcardItem[]
  souvenirs: SouvenirItem[]
  visitedSpotIds: string[]
}

export interface DiaryEntry {
  id: string
  dateKey?: string
  origin?: 'auto' | 'manual'
  read?: boolean
  topics?: string[]
  content: string
  moodEmoji: string
  stageTitle: string
  createdAt: number
  userReply?: string
  generatedBy?: 'llm' | 'fallback'
  modelUsed?: string
}

export interface PetProfile {
  name: string
  ownerName: string
  /** 0 - 160+ continuous bond score driving the 4 stages */
  bond: number
  firstMetAt: number
  lastInteractionAt: number
  /** Timestamp of the last chat exchange (kept separate from petting/feeding `lastInteractionAt`) */
  lastChatAt?: number
  totalChats: number
  totalPets: number
  totalSnacks: number
  /** Recent physical touch/care event injected once into the next turn */
  pendingTouchHint: string | null
  activeExpression: ExpressionId
}

export interface DynamicFormVector {
  /** -1 (exhausted/late night) .. +1 (energetic/refreshed) */
  energy: number
  /** -1 (stressed/down) .. +1 (warm/cheerful) */
  mood: number
  /** 0 .. 1 (needs gentle care: sleep deficit, low water, cold/rain, tired) */
  careNeed: number
  /** 0 .. 1 (work/study/pomodoro concentration mode) */
  focus: number
  /** 0 .. 1 (curiosity, sharing, outings, exploring) */
  curiosity: number
  /** 0 .. 1 (social longing / bond warmth / long gap) */
  socialPull: number
  /** 0 .. 1 (time-sensitive urgency: due open loop, sudden weather shift) */
  urgency: number
  /** -1 (in refractory cooldown) .. +1 (fresh / unmentioned) */
  novelty: number
}

export interface ResonanceState {
  /** Exponential moving average of recent conversational form (emotional inertia) */
  emaForm?: DynamicFormVector
  /** Last timestamp Aibo autonomously initiated a proactive topic */
  lastProactiveAt?: number
  /** Refractory timestamps per atomId so she never repeats proactive topics */
  proactiveHistory?: Record<string, number>
  /** Number of consecutive proactive openers unanswered by the user (No-Nag Backoff) */
  unansweredProactiveCount?: number
  /** Short label of the last autonomous topic she brought up */
  lastProactiveSummary?: string
}

export interface ChatArchiveDigest {
  id: string
  createdAt: number
  fromTs: number
  toTs: number
  turnCount: number
  topics: string[]
  summary: string
  starredQuotes: string[]
  firstUserQuote?: string
  firstTurnAt?: number
  summarySource?: 'llm' | 'local'
}

export interface PetAppState {
  version: number
  memoryRuleVersion?: number
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  turns: ChatTurn[]
  weather: WeatherState
  hydration: HydrationState
  pomodoro: PomodoroState
  sleep: SleepState
  diary: DiaryEntry[]
  dailyLogs: Record<string, DailyActivityLog>
  outing: OutingState
  wishlist: WishItem[]
  resonance?: ResonanceState
  chatArchives?: ChatArchiveDigest[]
}
