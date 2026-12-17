import type { BondStageId, DailyActivityLog, PetProfile } from '../types/pet'
import { daysTogether } from '../utils/id'
import { getLocalDateKey, pruneDailyLogs } from './storage/defaults'

export const DAILY_BOND_FULL_CAP = 12
export const DAILY_BOND_MAX_CAP = 18

export interface CompanionRankSpec {
  level: number
  minBond: number
  nextBond: number
  stageId: BondStageId
  title: string
  subtitle: string
  badge: string
}

export const COMPANION_RANKS: CompanionRankSpec[] = [
  {
    level: 1,
    minBond: 0,
    nextBond: 25,
    stageId: 'shy',
    title: '剛來到你身邊',
    subtitle: '有點怕生，正安靜觀察你',
    badge: '🌱',
  },
  {
    level: 2,
    minBond: 25,
    nextBond: 65,
    stageId: 'warming',
    title: '慢慢認得你',
    subtitle: '戒心放下來了，開始期待你來',
    badge: '☁️',
  },
  {
    level: 3,
    minBond: 65,
    nextBond: 120,
    stageId: 'cozy',
    title: '開始黏人了',
    subtitle: '會在角落等你，偶爾小嘴硬一下',
    badge: '🍪',
  },
  {
    level: 4,
    minBond: 120,
    nextBond: 240,
    stageId: 'bonded',
    title: '離不開你了',
    subtitle: '默契滿分，習慣隨時窩在你旁邊',
    badge: '🧡',
  },
  {
    level: 5,
    minBond: 240,
    nextBond: 420,
    stageId: 'bonded',
    title: '默契拍檔',
    subtitle: '不用多說也能接住彼此的節奏',
    badge: '✨',
  },
  {
    level: 6,
    minBond: 420,
    nextBond: 680,
    stageId: 'bonded',
    title: '靈魂室友',
    subtitle: '生活碎片裡都有彼此的位子',
    badge: '🌙',
  },
  {
    level: 7,
    minBond: 680,
    nextBond: 1000,
    stageId: 'bonded',
    title: '日常老友',
    subtitle: '平淡的日子因為有你而踏實',
    badge: '🏡',
  },
]

const LV8_START_BOND = 1000
const LV8_STEP_BOND = 400

export function getCompanionRank(bond: number): CompanionRankSpec {
  const safeBond = Math.max(0, bond)
  if (safeBond >= LV8_START_BOND) {
    const extraTier = Math.floor((safeBond - LV8_START_BOND) / LV8_STEP_BOND)
    const minBond = LV8_START_BOND + extraTier * LV8_STEP_BOND
    return {
      level: 8 + extraTier,
      minBond,
      nextBond: minBond + LV8_STEP_BOND,
      stageId: 'bonded',
      title: '一輩子的小貓',
      subtitle: '細水長流，一直陪在你身邊',
      badge: '💫',
    }
  }
  let current = COMPANION_RANKS[0]
  for (const rank of COMPANION_RANKS) {
    if (safeBond >= rank.minBond) {
      current = rank
    }
  }
  return current
}

export function getCompanionRankProgressPct(bond: number): number {
  const safeBond = Math.max(0, bond)
  const rank = getCompanionRank(safeBond)
  const span = Math.max(1, rank.nextBond - rank.minBond)
  return Math.max(0, Math.min(100, Math.round(((safeBond - rank.minBond) / span) * 100)))
}

export function computeCappedBondDelta(earnedToday: number, rawDelta: number): number {
  const safeEarned = Math.max(0, earnedToday)
  if (rawDelta <= 0 || safeEarned >= DAILY_BOND_MAX_CAP) return 0

  const fullPart = Math.min(rawDelta, Math.max(0, DAILY_BOND_FULL_CAP - safeEarned))
  const overflow = rawDelta - fullPart
  const remainingCap = Math.max(0, DAILY_BOND_MAX_CAP - (safeEarned + fullPart))
  if (overflow <= 0 || remainingCap <= 0) return fullPart

  if (fullPart === 0 && rawDelta < 2) {
    return 0
  }
  const tapered =
    fullPart === 0 ? Math.max(1, Math.floor(overflow / 2)) : Math.floor(overflow / 2)
  return fullPart + Math.min(remainingCap, tapered)
}

export interface CappedBondProgressResult {
  appliedDelta: number
  nextBond: number
  beforeRank: CompanionRankSpec
  afterRank: CompanionRankSpec
  leveledUp: boolean
  hitSoftCap: boolean
  earnedTodayAfter: number
  nextDailyLogs: Record<string, DailyActivityLog>
}

export function applyCappedBondProgress(params: {
  pet: PetProfile
  dailyLogs: Record<string, DailyActivityLog>
  rawDelta: number
  nowMs?: number
}): CappedBondProgressResult {
  const { pet, dailyLogs, rawDelta, nowMs = Date.now() } = params
  const todayKey = getLocalDateKey(new Date(nowMs))
  const safeLogs = dailyLogs ?? {}
  const existingLog: DailyActivityLog = safeLogs[todayKey] ?? {
    dateKey: todayKey,
    chatCount: 0,
    photosShared: 0,
    petsToday: 0,
    overlayPetsToday: 0,
    snacksToday: [],
    overlaySnacksToday: 0,
  }
  const earnedToday = Math.max(0, existingLog.bondEarnedToday ?? 0)
  const appliedDelta = computeCappedBondDelta(earnedToday, rawDelta)
  const baseBond = Math.max(0, pet.bond)
  const nextBond = baseBond + appliedDelta
  const beforeRank = getCompanionRank(baseBond)
  const afterRank = getCompanionRank(nextBond)
  const leveledUp = afterRank.level > beforeRank.level
  const earnedTodayAfter = earnedToday + appliedDelta
  const hitSoftCap = rawDelta > 0 && appliedDelta < rawDelta

  const nextDailyLogs =
    appliedDelta > 0 || leveledUp
      ? pruneDailyLogs({
          ...safeLogs,
          [todayKey]: {
            ...existingLog,
            bondEarnedToday: earnedTodayAfter,
            ...(leveledUp ? { stageUpTo: afterRank.level } : {}),
          },
        })
      : safeLogs

  return {
    appliedDelta,
    nextBond,
    beforeRank,
    afterRank,
    leveledUp,
    hitSoftCap,
    earnedTodayAfter,
    nextDailyLogs,
  }
}

export interface AnniversaryMilestone {
  days: number
  label: string
  emoji: string
}

export interface AnniversaryStatus {
  days: number
  firstMetDateLabel: string
  activeCelebration: AnniversaryMilestone | null
  isCelebratingNow: boolean
  nextMilestone: (AnniversaryMilestone & { remainingDays: number }) | null
  rank: CompanionRankSpec
  rankProgressPct: number
}

const BASE_MILESTONES: AnniversaryMilestone[] = [
  { days: 7, label: '相伴滿一週', emoji: '🌱' },
  { days: 14, label: '相伴兩週', emoji: '☁️' },
  { days: 30, label: '滿月紀念', emoji: '🌙' },
  { days: 50, label: '相伴 50 天', emoji: '🍪' },
  { days: 100, label: '百日紀念', emoji: '💯' },
  { days: 180, label: '相伴半年', emoji: '✨' },
  { days: 365, label: '一週年紀念', emoji: '🎂' },
]

export function getAnniversaryStatus(
  pet: PetProfile,
  _counts: { memoriesCount: number; diaryCount: number; postcardCount: number },
  nowMs = Date.now()
): AnniversaryStatus {
  const days = daysTogether(pet.firstMetAt, nowMs)
  const metDate = new Date(pet.firstMetAt)
  const firstMetDateLabel = `${metDate.getFullYear()}/${String(metDate.getMonth() + 1).padStart(2, '0')}/${String(metDate.getDate()).padStart(2, '0')}`

  const maxYears = Math.max(1, Math.floor(days / 365) + 2)
  const milestones: AnniversaryMilestone[] = [...BASE_MILESTONES]
  for (let year = 2; year <= maxYears; year++) {
    milestones.push({
      days: year * 365,
      label: `第 ${year} 週年紀念`,
      emoji: '🎂',
    })
  }

  let activeCelebration: AnniversaryMilestone | null = null
  for (const m of milestones) {
    if (days >= m.days && days <= m.days + 2) {
      activeCelebration = m
    }
  }

  const next = milestones.find((m) => m.days > days) ?? null
  const nextMilestone = next ? { ...next, remainingDays: next.days - days } : null
  const rank = getCompanionRank(pet.bond)
  const rankProgressPct = getCompanionRankProgressPct(pet.bond)

  return {
    days,
    firstMetDateLabel,
    activeCelebration,
    isCelebratingNow: Boolean(activeCelebration),
    nextMilestone,
    rank,
    rankProgressPct,
  }
}
