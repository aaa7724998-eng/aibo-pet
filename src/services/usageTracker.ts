import type { ProviderId } from '../types/pet'

export interface TokenUsage {
  promptTokens: number
  outputTokens: number
  totalTokens: number
}

export interface ModelDailyUsage {
  provider: ProviderId
  model: string
  requests: number
  backgroundRequests: number
  promptTokens: number
  outputTokens: number
  totalTokens: number
  lastUsedAt: number
}

export interface DailyUsageStore {
  pacificDate: string
  models: Record<string, ModelDailyUsage>
}

const USAGE_KEY = 'aibo_pet_daily_usage_v1'
const USAGE_EVENT = 'aibo-pet-usage-updated'

export function getPacificDateString(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date)
  } catch {
    return date.toISOString().slice(0, 10)
  }
}

export function getTimeUntilPacificReset(now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(now)

    const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? 0) % 24
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? 0)
    const remainingMinutes = Math.max(1, 24 * 60 - (hour * 60 + minute))
    const h = Math.floor(remainingMinutes / 60)
    const m = remainingMinutes % 60
    return `${h} 小時 ${m} 分`
  } catch {
    return '每日太平洋午夜'
  }
}

export function loadDailyUsage(): DailyUsageStore {
  const today = getPacificDateString()
  if (typeof window === 'undefined') return { pacificDate: today, models: {} }
  try {
    const raw = window.localStorage.getItem(USAGE_KEY)
    if (!raw) return { pacificDate: today, models: {} }
    const parsed = JSON.parse(raw) as Partial<DailyUsageStore>
    if (parsed.pacificDate !== today || !parsed.models || typeof parsed.models !== 'object') {
      const fresh: DailyUsageStore = { pacificDate: today, models: {} }
      window.localStorage.setItem(USAGE_KEY, JSON.stringify(fresh))
      return fresh
    }
    return { pacificDate: today, models: parsed.models }
  } catch {
    return { pacificDate: today, models: {} }
  }
}

function saveDailyUsage(store: DailyUsageStore): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(USAGE_KEY, JSON.stringify(store))
    window.dispatchEvent(new CustomEvent(USAGE_EVENT))
  } catch {
    // ignore storage errors
  }
}

export function recordApiUsage(params: {
  provider: ProviderId
  model: string
  usage?: TokenUsage | null
  isBackground?: boolean
}): DailyUsageStore {
  const store = loadDailyUsage()
  const key = `${params.provider}:${params.model}`
  const existing: ModelDailyUsage = store.models[key] ?? {
    provider: params.provider,
    model: params.model,
    requests: 0,
    backgroundRequests: 0,
    promptTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    lastUsedAt: 0,
  }

  const u = params.usage
  store.models[key] = {
    ...existing,
    requests: existing.requests + 1,
    backgroundRequests: existing.backgroundRequests + (params.isBackground ? 1 : 0),
    promptTokens: existing.promptTokens + Math.max(0, u?.promptTokens ?? 0),
    outputTokens: existing.outputTokens + Math.max(0, u?.outputTokens ?? 0),
    totalTokens: existing.totalTokens + Math.max(0, u?.totalTokens ?? 0),
    lastUsedAt: Date.now(),
  }
  saveDailyUsage(store)
  return store
}

export function resetDailyUsage(): DailyUsageStore {
  const fresh: DailyUsageStore = { pacificDate: getPacificDateString(), models: {} }
  saveDailyUsage(fresh)
  return fresh
}

export function subscribeDailyUsage(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const handler = () => cb()
  window.addEventListener(USAGE_EVENT, handler)
  return () => window.removeEventListener(USAGE_EVENT, handler)
}
