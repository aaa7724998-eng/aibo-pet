import { describe, expect, it } from 'vitest'
import type { SleepSession } from '../types/pet'
import { mergeSleepSessions } from './healthConnectBridge'
import { estimateSleepStagesFromEpochs } from './sleepActigraphy'
import {
  buildSleepChatMessage,
  createSleepSession,
  resolveSleepTrackingQuality,
} from './sleepService'

const BASE_START = new Date('2026-12-16T00:30:00').getTime()
const BASE_END = BASE_START + 450 * 60_000

describe('sleepSystem 2.0: Health Connect priority and honest duration-only degradation', () => {
  it('ranks Health Connect wearable records strictly above phone actigraphy and duration-only sessions', () => {
    const phoneActigraphy: SleepSession = createSleepSession({
      startTimeMs: BASE_START,
      endTimeMs: BASE_END,
      source: 'companion',
      sourceLabel: '手機翻身估算',
      deepMin: 75,
      remMin: 60,
      lightMin: 300,
      awakeMin: 15,
    })

    const hcWearableStaged: SleepSession = createSleepSession({
      startTimeMs: BASE_START + 5 * 60_000,
      endTimeMs: BASE_END,
      source: 'health_connect',
      sourceLabel: 'Garmin',
      deepMin: 95,
      remMin: 90,
      lightMin: 250,
      awakeMin: 10,
    })

    const hcDurationOnly: SleepSession = createSleepSession({
      startTimeMs: BASE_START + 5 * 60_000,
      endTimeMs: BASE_END,
      source: 'health_connect',
      sourceLabel: 'Samsung Health',
    })

    const companionDurationOnly: SleepSession = createSleepSession({
      startTimeMs: BASE_START,
      endTimeMs: BASE_END,
      source: 'companion',
      sourceLabel: '陪睡時長紀錄（放床墊角邊可測翻身）',
    })

    // 1. HC wearable stages beat phone actigraphy
    const merged1 = mergeSleepSessions([phoneActigraphy], [hcWearableStaged])
    expect(merged1).toHaveLength(1)
    expect(merged1[0].source).toBe('health_connect')
    expect(merged1[0].sourceLabel).toBe('Garmin')

    // 2. Even duration-only HC beats phone actigraphy on the same night
    const merged2 = mergeSleepSessions([phoneActigraphy], [hcDurationOnly])
    expect(merged2).toHaveLength(1)
    expect(merged2[0].source).toBe('health_connect')

    // 3. A later low-signal companion run never overwrites an existing HC wearable record
    const merged3 = mergeSleepSessions([hcWearableStaged], [companionDurationOnly])
    expect(merged3).toHaveLength(1)
    expect(merged3[0].source).toBe('health_connect')
    expect(merged3[0].deepMin).toBe(95)
  })

  it('infers resolveSleepTrackingQuality accurately for explicit and legacy sessions', () => {
    const legacyWearable: SleepSession = {
      id: 'hc1',
      startTimeMs: BASE_START,
      endTimeMs: BASE_END,
      durationMin: 450,
      deepMin: 80,
      remMin: 70,
      lightMin: 280,
      awakeMin: 20,
      score: 92,
      source: 'health_connect',
    }
    const legacyPhoneStaged: SleepSession = {
      id: 'c1',
      startTimeMs: BASE_START,
      endTimeMs: BASE_END,
      durationMin: 450,
      deepMin: 70,
      remMin: 60,
      lightMin: 300,
      awakeMin: 20,
      score: 88,
      source: 'companion',
    }
    const legacyFlatCompanion: SleepSession = {
      id: 'c2',
      startTimeMs: BASE_START,
      endTimeMs: BASE_END,
      durationMin: 450,
      score: 100,
      source: 'companion',
    }

    expect(resolveSleepTrackingQuality(legacyWearable)).toBe('wearable_stages')
    expect(resolveSleepTrackingQuality(legacyPhoneStaged)).toBe('actigraphy')
    expect(resolveSleepTrackingQuality(legacyFlatCompanion)).toBe('duration_only')
  })

  it('degrades low-signal nightstand runs honestly without fabricated sleep score in chat messages', () => {
    const flatEpochs = Array.from({ length: 420 }, () => 0.1)
    const est = estimateSleepStagesFromEpochs({
      epochs: flatEpochs,
      startTimeMs: BASE_START,
      endTimeMs: BASE_START + 420 * 60_000,
    })
    expect(est.sensorQuality).toBe('low_signal')
    expect(est.sourceLabel).toContain('陪睡時長紀錄')

    const session = createSleepSession({
      startTimeMs: BASE_START,
      endTimeMs: BASE_START + 420 * 60_000,
      source: 'companion',
      sourceLabel: est.sourceLabel,
      trackingQuality: 'duration_only',
    })
    const chatMsg = buildSleepChatMessage(session)
    expect(chatMsg).toContain('只記錄了時長')
    expect(chatMsg).not.toContain('睡眠分數')
  })
})
