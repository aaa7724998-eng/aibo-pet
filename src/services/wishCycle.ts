import type { PetAppState, ResonanceState, WishItem } from '../types/pet'
import { uid } from '../utils/id'
import { getBondStage } from './bondStages'
import { getMemorySubject } from './memoryPerspective'
import { PET_DESIRE_GOAL_RE } from './petSelfPatterns'
import { bigramCosineSimilarity } from './textSimilarity'

export const WISH_BACKOFF_STEPS_MS = [
  48 * 3_600_000,
  5 * 86_400_000,
  10 * 86_400_000,
] as const

export const MAX_OPEN_AIBO_WISHES = 5
export const MAX_OPEN_ORGANIC_WISHES = 3
export const MIN_ORGANIC_SPROUT_GAP_MS = 3 * 86_400_000

export function getWishRefractoryMs(mentionCount: number): number {
  if (mentionCount <= 1) return WISH_BACKOFF_STEPS_MS[0]
  if (mentionCount === 2) return WISH_BACKOFF_STEPS_MS[1]
  return WISH_BACKOFF_STEPS_MS[2]
}

export function isWishInBackoff(
  wish: WishItem,
  resonance: ResonanceState | undefined,
  nowMs = Date.now()
): boolean {
  const hist = resonance?.proactiveHistory
  const candidates = [
    wish.lastProactiveMentionAt,
    hist?.[`wish:${wish.id}`],
    hist?.[`desire:wish_urge_${wish.id}`],
  ].filter((ts): ts is number => typeof ts === 'number' && ts > 0 && ts <= nowMs)

  if (hist) {
    const legacyPrefix = `desire:wish_urge_${wish.id}:`
    for (const [key, ts] of Object.entries(hist)) {
      if (key.startsWith(legacyPrefix) && typeof ts === 'number' && ts > 0 && ts <= nowMs) {
        candidates.push(ts)
      }
    }
  }

  if (candidates.length === 0) return false
  const lastTs = Math.max(...candidates)
  const mentionCount = Math.max(1, wish.proactiveMentionCount ?? 1)
  return nowMs - lastTs < getWishRefractoryMs(mentionCount)
}

export function computeWishSalience(wish: WishItem, outOfWindow: boolean): number {
  if (outOfWindow) return 0.15
  const mentions = Math.min(4, Math.max(0, wish.proactiveMentionCount ?? 0))
  return Math.max(0.42, Number((0.66 - mentions * 0.06).toFixed(3)))
}

export function recordProactiveWishMentions(
  wishlist: WishItem[],
  firedAtomIds: string[],
  nowMs = Date.now()
): WishItem[] {
  const targetWishIds = new Set<string>()
  for (const atomId of firedAtomIds) {
    if (atomId.startsWith('wish:')) {
      targetWishIds.add(atomId.slice('wish:'.length))
    } else if (atomId.startsWith('desire:wish_urge_')) {
      targetWishIds.add(atomId.slice('desire:wish_urge_'.length))
    }
  }
  if (targetWishIds.size === 0) return wishlist

  let changed = false
  const next = wishlist.map((w) => {
    if (!targetWishIds.has(w.id) || w.done) return w
    changed = true
    return {
      ...w,
      proactiveMentionCount: (w.proactiveMentionCount ?? 0) + 1,
      lastProactiveMentionAt: nowMs,
    }
  })
  return changed ? next : wishlist
}

function buildContextCompanionSeeds(state: PetAppState, nowMs: number): string[] {
  const hour = new Date(nowMs).getHours()
  const w = state.weather?.current
  const isRainy =
    w?.condition === 'rainy' || w?.condition === 'storm' || (w?.precipProbPct ?? 0) >= 60
  const isNight = hour >= 19 || hour < 5
  const stage = getBondStage(state.pet.bond)

  const pool: string[] = []
  if (isRainy) {
    pool.push(
      '下雨天一起窩著聽雨聲喝熱可可',
      '等雨停後想跟你去買熱呼呼的點心'
    )
  }
  if (isNight) {
    pool.push(
      '找個晚上跟你一起聽完同一張專輯',
      '睡前聽你隨口分享今天發生的一件小事'
    )
  } else {
    pool.push(
      '週末找個有樹蔭的地方一起發呆乘涼',
      '一起拍一張今天路上看到的有趣風景'
    )
  }
  if (stage.level >= 3) {
    pool.push(
      '哪天你休假時想賴著你放空一整個下午',
      '想跟你一起試一家沒吃過的小店'
    )
  }
  pool.push(
    '想聽你推薦一首最近一直在循環的歌',
    '一起在好天氣那天出門繞一條沒走過的路',
    '想找一天跟你安安靜靜吃頓舒服的晚餐'
  )
  return pool
}

export function maybeSproutOrganicWish(
  state: PetAppState,
  opts?: { nowMs?: number; force?: boolean }
): { wish: WishItem; source: 'pet_memory' | 'companion_seed' } | null {
  const nowMs = opts?.nowMs ?? Date.now()
  const force = Boolean(opts?.force)

  const openAibo = state.wishlist.filter((w) => w.owner === 'aibo' && !w.done)
  if (openAibo.length >= MAX_OPEN_AIBO_WISHES) return null

  if (!force) {
    const openOrganic = openAibo.filter((w) => w.origin === 'organic')
    if (openOrganic.length >= MAX_OPEN_ORGANIC_WISHES) return null

    let latestOrganicAt = 0
    for (const w of state.wishlist) {
      if (w.origin === 'organic' && w.createdAt > latestOrganicAt) {
        latestOrganicAt = w.createdAt
      }
    }
    if (latestOrganicAt > 0 && nowMs - latestOrganicAt < MIN_ORGANIC_SPROUT_GAP_MS) {
      return null
    }
  }

  const isDuplicateWish = (candidateText: string): boolean =>
    state.wishlist.some((w) => bigramCosineSimilarity(candidateText, w.text) >= 0.45)

  // Source 1: Aibo's OWN goal memories (`subject: 'pet'`), strictly isolated from owner memories
  const petGoals = state.memories
    .filter((m) => {
      if (!m || m.supersededById) return false
      if (getMemorySubject(m) !== 'pet') return false
      if (!(m.category === 'goal' || PET_DESIRE_GOAL_RE.test(m.text))) return false
      return (m.salience ?? 0) >= 0.65 || (m.reinforcements ?? 1) >= 2
    })
    .sort((a, b) => (b.salience ?? 0) - (a.salience ?? 0) || b.createdAt - a.createdAt)

  for (const mem of petGoals) {
    const cleaned = mem.text.replace(/[。.…~～！？!?]+$/g, '').trim().slice(0, 30)
    if (cleaned.length < 6 || isDuplicateWish(cleaned)) continue
    return {
      source: 'pet_memory',
      wish: {
        id: uid('wish'),
        text: cleaned,
        owner: 'aibo',
        done: false,
        createdAt: nowMs,
        origin: 'organic',
      },
    }
  }

  // Source 2: Context-matched companion pool when bottle is running low or wishes are stale
  const shouldSeed =
    force ||
    openAibo.length < 2 ||
    openAibo.every((w) => (w.proactiveMentionCount ?? 0) >= 2)
  if (!shouldSeed) return null

  const seeds = buildContextCompanionSeeds(state, nowMs)
  const offset = state.wishlist.length % seeds.length
  const rotated = [...seeds.slice(offset), ...seeds.slice(0, offset)]
  const picked = rotated.find((text) => !isDuplicateWish(text))
  if (!picked) return null

  return {
    source: 'companion_seed',
    wish: {
      id: uid('wish'),
      text: picked,
      owner: 'aibo',
      done: false,
      createdAt: nowMs,
      origin: 'organic',
    },
  }
}
