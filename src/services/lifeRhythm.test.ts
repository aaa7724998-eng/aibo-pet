import { describe, expect, it } from 'vitest'
import { buildStageDailyNotificationCopy } from './nativeBridge'
import {
  applyRhythmToAmbientForm,
  buildRhythmDailyNotificationCopy,
  resolveEffectiveRhythm,
} from './lifeRhythm'
import { computePetInnerDesire } from './petDesireEngine'
import { buildPetSystemPrompt } from './promptBuilder'
import { encodeAmbientForm, neutralForm } from './resonanceEncoding'
import { evaluateProactiveEmergence } from './resonanceField'
import { computeSleepScore } from './sleepService'
import { createInitialPetState } from './storage'

describe('lifeRhythm: shift/standby and night-owl awareness', () => {
  it('keeps standard mode completely zero-overhead with empty contextTag and 0 threshold delta', () => {
    const saturdayNight = new Date('2026-12-12T20:00:00').getTime()
    const state = createInitialPetState(saturdayNight - 86_400_000)
    const rhythm = resolveEffectiveRhythm(state.settings, state.turns, saturdayNight)

    expect(rhythm.mode).toBe('standard')
    expect(rhythm.contextTag).toBe('')
    expect(rhythm.proactiveThresholdDelta).toBe(0)
    expect(rhythm.suppressWeekendTag).toBe(false)

    const prompt = buildPetSystemPrompt({ pet: state.pet, memories: [], now: new Date(saturdayNight) })
    expect(prompt).toContain('（週末）')
  })

  it('auto-detects on_duty and off_duty from recent turns, raises threshold on duty, and suppresses weekend tags', () => {
    const satNoon = new Date('2026-12-12T12:30:00').getTime()
    const state = createInitialPetState(satNoon - 3 * 86_400_000)
    state.settings.lifeRhythm = 'shift_standby'
    state.settings.shiftDutyState = 'auto'
    state.pet.lastChatAt = satNoon - 3 * 3_600_000
    state.turns = [
      { id: 'u1', role: 'user', bubbles: ['今天開始 24 小時備勤'], createdAt: satNoon - 3 * 3_600_000 },
    ]

    const onDuty = resolveEffectiveRhythm(state.settings, state.turns, satNoon)
    expect(onDuty.duty).toBe('on_duty')
    expect(onDuty.proactiveThresholdDelta).toBe(0.08)
    expect(onDuty.suppressWeekendTag).toBe(true)

    const em = evaluateProactiveEmergence({ state, nowMs: satNoon })
    expect(em.threshold).toBeCloseTo(0.62, 2)

    const prompt = buildPetSystemPrompt({
      pet: state.pet,
      memories: [],
      rhythmHint: onDuty.contextTag,
      suppressWeekendTag: onDuty.suppressWeekendTag,
      now: new Date(satNoon),
    })
    expect(prompt).toContain('輪班備勤中')
    expect(prompt).not.toContain('（週末）')

    const desire = computePetInnerDesire(state, satNoon)
    expect(desire.activityUrge.title).not.toContain('下班放空')

    // Transition to off_duty
    const later = satNoon + 3_600_000
    state.turns.push({ id: 'u2', role: 'user', bubbles: ['剛退勤補眠中'], createdAt: later - 600_000 })
    const offDuty = resolveEffectiveRhythm(state.settings, state.turns, later)
    expect(offDuty.duty).toBe('off_duty')
    expect(offDuty.isRestDay).toBe(true)

    // Manual override beats chat auto-detection
    const forcedOn = resolveEffectiveRhythm(
      { ...state.settings, shiftDutyState: 'on_duty' },
      state.turns,
      later
    )
    expect(forcedOn.duty).toBe('on_duty')
  })

  it('keeps night_owl ambient energy awake past midnight and relaxed in morning hours', () => {
    const midnight = new Date('2026-12-16T00:30:00').getTime()
    const morning = new Date('2026-12-16T08:00:00').getTime()
    const state = createInitialPetState(midnight - 86_400_000)
    state.settings.lifeRhythm = 'night_owl'

    const midForm = encodeAmbientForm(state, midnight)
    const mornForm = encodeAmbientForm(state, morning)
    expect(midForm.energy).toBeGreaterThan(0)
    expect(mornForm.energy).toBeLessThan(0)

    const mornRhythm = resolveEffectiveRhythm(state.settings, [], morning)
    expect(mornRhythm.proactiveThresholdDelta).toBe(0.08)

    const tweaked = applyRhythmToAmbientForm(neutralForm(), mornRhythm, 8)
    expect(tweaked.energy).toBe(-0.45)
  })

  it('scores post-shift daytime recovery sleep fairly and avoids scolding standby notifications', () => {
    const dayStart = new Date('2026-12-16T09:00:00').getTime()
    const stages = { deepMin: 100, remMin: 95, lightMin: 245, awakeMin: 10 }
    const standardScore = computeSleepScore(450, dayStart, stages, 'standard')
    const shiftScore = computeSleepScore(450, dayStart, stages, 'shift_standby')
    expect(shiftScore).toBeGreaterThan(standardScore)
    expect(shiftScore).toBeGreaterThanOrEqual(95)

    const notes = buildRhythmDailyNotificationCopy(
      'Aibo',
      150,
      'shift_standby',
      'on_duty',
      buildStageDailyNotificationCopy
    )
    expect(notes).toHaveLength(3)
    const joined = notes.map((n) => n.body).join(' ')
    expect(joined).not.toMatch(/不准滑手機|快去睡覺/)
    expect(joined).toContain('備勤')
  })
})
