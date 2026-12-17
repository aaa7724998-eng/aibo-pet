import { describe, expect, it } from 'vitest'
import {
  applyCappedBondProgress,
  computeCappedBondDelta,
  DAILY_BOND_FULL_CAP,
  DAILY_BOND_MAX_CAP,
  getAnniversaryStatus,
  getCompanionRank,
  getCompanionRankProgressPct,
} from './bondProgression'
import { createInitialPetState, getLocalDateKey } from './storage'

describe('bondProgression: Lv.5+ ranks, daily soft cap, and anniversaries', () => {
  it('progresses smoothly across Lv.1..Lv.7 and continues Lv.8+ every 400 bond', () => {
    expect(getCompanionRank(0).level).toBe(1)
    expect(getCompanionRank(25).level).toBe(2)
    expect(getCompanionRank(65).level).toBe(3)
    expect(getCompanionRank(120).level).toBe(4)
    expect(getCompanionRank(239).level).toBe(4)
    expect(getCompanionRank(240)).toMatchObject({ level: 5, title: '默契拍檔', stageId: 'bonded' })
    expect(getCompanionRank(420)).toMatchObject({ level: 6, title: '靈魂室友', stageId: 'bonded' })
    expect(getCompanionRank(680)).toMatchObject({ level: 7, title: '日常老友', stageId: 'bonded' })
    expect(getCompanionRank(1000)).toMatchObject({ level: 8, title: '一輩子的小貓', stageId: 'bonded' })
    expect(getCompanionRank(1400)).toMatchObject({ level: 9, title: '一輩子的小貓', stageId: 'bonded' })

    expect(getCompanionRankProgressPct(240)).toBe(0)
    expect(getCompanionRankProgressPct(330)).toBe(50)
    expect(getCompanionRankProgressPct(1200)).toBe(50)
  })

  it('enforces the daily soft cap cleanly across full, taper, and max zones', () => {
    expect(computeCappedBondDelta(0, 3)).toBe(3)
    expect(computeCappedBondDelta(10, 3)).toBe(2)
    expect(computeCappedBondDelta(DAILY_BOND_FULL_CAP, 1)).toBe(0)
    expect(computeCappedBondDelta(DAILY_BOND_FULL_CAP, 2)).toBe(1)
    expect(computeCappedBondDelta(DAILY_BOND_FULL_CAP, 3)).toBe(1)
    expect(computeCappedBondDelta(17, 3)).toBe(1)
    expect(computeCappedBondDelta(DAILY_BOND_MAX_CAP, 3)).toBe(0)
  })

  it('updates bondEarnedToday and records stageUpTo when crossing into Lv.5+', () => {
    const nowMs = new Date('2026-12-16T20:00:00').getTime()
    const todayKey = getLocalDateKey(new Date(nowMs))
    const initial = createInitialPetState(nowMs)
    initial.pet.bond = 239

    const res = applyCappedBondProgress({
      pet: initial.pet,
      dailyLogs: initial.dailyLogs,
      rawDelta: 3,
      nowMs,
    })

    expect(res.appliedDelta).toBe(3)
    expect(res.nextBond).toBe(242)
    expect(res.beforeRank.level).toBe(4)
    expect(res.afterRank.level).toBe(5)
    expect(res.leveledUp).toBe(true)
    expect(res.hitSoftCap).toBe(false)
    expect(res.nextDailyLogs[todayKey]?.bondEarnedToday).toBe(3)
    expect(res.nextDailyLogs[todayKey]?.stageUpTo).toBe(5)
  })

  it('evaluates anniversary celebration windows (day 1, 7, 9, 10, 30, 365, 730)', () => {
    const DAY = 86_400_000
    const firstMetAt = new Date('2026-01-01T10:00:00').getTime()
    const pet = { ...createInitialPetState(firstMetAt).pet, bond: 260 }
    const counts = { memoriesCount: 12, diaryCount: 5, postcardCount: 2 }

    const day1 = getAnniversaryStatus(pet, counts, firstMetAt + 1000)
    expect(day1.days).toBe(1)
    expect(day1.isCelebratingNow).toBe(false)
    expect(day1.nextMilestone).toMatchObject({ days: 7, label: '相伴滿一週', remainingDays: 6 })

    const day7 = getAnniversaryStatus(pet, counts, firstMetAt + 6 * DAY)
    expect(day7.days).toBe(7)
    expect(day7.activeCelebration?.label).toBe('相伴滿一週')

    const day9 = getAnniversaryStatus(pet, counts, firstMetAt + 8 * DAY)
    expect(day9.days).toBe(9)
    expect(day9.activeCelebration?.label).toBe('相伴滿一週')

    const day10 = getAnniversaryStatus(pet, counts, firstMetAt + 9 * DAY)
    expect(day10.days).toBe(10)
    expect(day10.activeCelebration).toBeNull()
    expect(day10.nextMilestone?.label).toBe('相伴兩週')

    const day30 = getAnniversaryStatus(pet, counts, firstMetAt + 29 * DAY)
    expect(day30.days).toBe(30)
    expect(day30.activeCelebration?.label).toBe('滿月紀念')

    const day365 = getAnniversaryStatus(pet, counts, firstMetAt + 364 * DAY)
    expect(day365.days).toBe(365)
    expect(day365.activeCelebration?.label).toBe('一週年紀念')

    const day730 = getAnniversaryStatus(pet, counts, firstMetAt + 729 * DAY)
    expect(day730.days).toBe(730)
    expect(day730.activeCelebration?.label).toBe('第 2 週年紀念')
    expect(day730.nextMilestone).toMatchObject({ days: 1095, label: '第 3 週年紀念', remainingDays: 365 })
  })
})
