import type { MemoryKind, MemoryNote } from '../types/pet'

const DAY_MS = 86_400_000

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function formatMonthDay(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/**
 * Anchors relative future date words (明天/明早/後天/大後天) to concrete M/D calendar dates
 * so a memory created on 12/8 never misleads Aibo into thinking it's still "tomorrow" days later.
 */
export function anchorRelativeDateInMemory(text: string, nowMs: number): string {
  if (!/(?:大後天|後天|明天|明早)/.test(text)) return text
  return text
    .replace(/大後天/g, formatMonthDay(nowMs + 3 * DAY_MS))
    .replace(/後天/g, formatMonthDay(nowMs + 2 * DAY_MS))
    .replace(/明早/g, `${formatMonthDay(nowMs + DAY_MS)}早上`)
    .replace(/明天/g, formatMonthDay(nowMs + DAY_MS))
    .slice(0, 34)
}

export function extractBigrams(text: string): string[] {
  const clean = text.toLowerCase().replace(/[^\u4e00-\u9fffa-z0-9]/g, '')
  const out: string[] = []
  for (const m of clean.matchAll(/[a-z0-9]{2,}/g)) {
    out.push(m[0])
  }
  for (const seg of clean.matchAll(/[\u4e00-\u9fff]+/g)) {
    const run = seg[0]
    if (run.length === 1) {
      out.push(run)
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        out.push(run.slice(i, i + 2))
      }
    }
  }
  return out
}

export function bigramCosineSimilarity(a: string, b: string): number {
  const ba = extractBigrams(a)
  const bb = extractBigrams(b)
  if (ba.length === 0 || bb.length === 0) return 0
  const fa = new Map<string, number>()
  const fb = new Map<string, number>()
  for (const x of ba) fa.set(x, (fa.get(x) ?? 0) + 1)
  for (const x of bb) fb.set(x, (fb.get(x) ?? 0) + 1)
  let dot = 0
  let na = 0
  let nb = 0
  for (const [k, v] of fa.entries()) {
    na += v * v
    const bv = fb.get(k)
    if (bv) dot += v * bv
  }
  for (const v of fb.values()) nb += v * v
  if (na === 0 || nb === 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

/**
 * Computes Ebbinghaus retention R(t) = exp(-dt / stabilityDays).
 * Reinforced memories grow exponentially in stability (5d -> 21d -> 60d -> 180d).
 */
export function computeStabilityDays(reinforcements: number, kind: MemoryKind): number {
  const r = Math.max(1, reinforcements)
  if (r >= 4) return 180
  if (r === 3) return 90
  if (r === 2) return 45
  return kind === 'profile' ? 21 : 6
}

export function computeMemoryRetention(memory: MemoryNote, nowMs = Date.now()): number {
  if (memory.source === 'manual' || memory.tier === 'core') return 1
  const last = memory.lastSeenAt ?? memory.createdAt
  const elapsedDays = Math.max(0, (nowMs - last) / DAY_MS)
  const stability =
    memory.stabilityDays ??
    computeStabilityDays(memory.reinforcements ?? 1, memory.kind ?? 'profile')
  return Number(Math.exp(-elapsedDays / Math.max(1, stability)).toFixed(3))
}
