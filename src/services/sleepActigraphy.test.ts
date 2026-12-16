import { describe, expect, it } from 'vitest'
import { estimateSleepStagesFromEpochs } from './sleepActigraphy'

describe('sleepActigraphy: pure-phone mattress movement sleep stage estimator', () => {
  it('classifies a calm 7.5h night with realistic deep, REM, light, and minimal awake stages', () => {
    const start = 1_735_000_000_000
    const totalMin = 450 // 7.5 hours
    const end = start + totalMin * 60_000

    // Synthetic mattress trace: brief settling -> deep still valleys + periodic small shifts + REM stillness
    const epochs: number[] = []
    for (let m = 0; m < totalMin; m++) {
      if (m < 8) {
        epochs.push(14) // settling into bed
      } else if (m % 90 === 45 || m % 90 === 88) {
        epochs.push(16) // normal between-cycle roll
      } else if (m % 90 < 15) {
        epochs.push(6) // light transition
      } else {
        epochs.push(1.2) // calm still sleep
      }
    }

    const res = estimateSleepStagesFromEpochs({ epochs, startTimeMs: start, endTimeMs: end })
    expect(res.sensorQuality).toBe('good')
    expect(res.sourceLabel).toBe('手機翻身估算')
    expect(res.deepMin).toBeGreaterThan(60)
    expect(res.remMin).toBeGreaterThan(45)
    expect(res.lightMin).toBeGreaterThan(30)
    expect(res.deepMin + res.remMin + res.lightMin + res.awakeMin).toBe(totalMin)
    expect(res.tossCount).toBeGreaterThanOrEqual(4)
  })

  it('produces significantly more awake/light and less deep sleep on a restless night', () => {
    const start = 1_735_000_000_000
    const totalMin = 360
    const end = start + totalMin * 60_000

    const calmEpochs = Array.from({ length: totalMin }, (_, m) => (m % 90 === 0 ? 14 : 1.0))
    const restlessEpochs = Array.from({ length: totalMin }, (_, m) =>
      m % 7 === 0 ? 28 : m % 3 === 0 ? 11 : 5
    )

    const calm = estimateSleepStagesFromEpochs({ epochs: calmEpochs, startTimeMs: start, endTimeMs: end })
    const restless = estimateSleepStagesFromEpochs({
      epochs: restlessEpochs,
      startTimeMs: start,
      endTimeMs: end,
    })

    expect(restless.awakeMin + restless.lightMin).toBeGreaterThan(calm.awakeMin + calm.lightMin)
    expect(restless.deepMin).toBeLessThan(calm.deepMin)
  })

  it('detects a rigid nightstand (flat zero vibration) honestly instead of fabricating stages', () => {
    const start = 1_735_000_000_000
    const end = start + 420 * 60_000
    const flatEpochs = Array.from({ length: 420 }, () => 0.1)

    const res = estimateSleepStagesFromEpochs({ epochs: flatEpochs, startTimeMs: start, endTimeMs: end })
    expect(res.sensorQuality).toBe('low_signal')
    expect(res.deepMin).toBe(0)
    expect(res.remMin).toBe(0)
    expect(res.sourceLabel).toContain('放床墊')
  })

  it('rejects a nightstand phone that only sees bedtime put-down and morning pick-up spikes', () => {
    const start = 1_735_000_000_000
    const totalMin = 420
    const end = start + totalMin * 60_000
    const epochs = Array.from({ length: totalMin }, (_, m) => {
      if (m < 5) return 25
      if (m >= 415) return 30
      return 0.1
    })

    const res = estimateSleepStagesFromEpochs({ epochs, startTimeMs: start, endTimeMs: end })
    expect(res.sensorQuality).toBe('low_signal')
    expect(res.deepMin).toBe(0)
    expect(res.remMin).toBe(0)
  })

  it('keeps calm 7.5h mattress sleep within realistic physiological deep/light/REM bounds', () => {
    const start = 1_735_000_000_000
    const totalMin = 450
    const end = start + totalMin * 60_000
    const epochs: number[] = []
    for (let m = 0; m < totalMin; m++) {
      if (m < 8) epochs.push(14)
      else if (m % 90 === 45 || m % 90 === 88) epochs.push(16)
      else if (m % 90 < 15) epochs.push(6)
      else epochs.push(1.2)
    }

    const res = estimateSleepStagesFromEpochs({ epochs, startTimeMs: start, endTimeMs: end })
    expect(res.sensorQuality).toBe('good')
    expect(res.deepMin / totalMin).toBeLessThanOrEqual(0.35)
    expect(res.lightMin / totalMin).toBeGreaterThanOrEqual(0.3)
    expect(res.remMin / totalMin).toBeLessThanOrEqual(0.32)
  })
})

