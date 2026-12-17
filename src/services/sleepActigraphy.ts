export interface ActigraphyEstimateInput {
  /** 1-minute movement intensity epochs (0..100 scale) captured during sleep */
  epochs: number[]
  startTimeMs: number
  endTimeMs: number
}

export interface ActigraphyEstimateResult {
  deepMin: number
  remMin: number
  lightMin: number
  awakeMin: number
  tossCount: number
  sensorQuality: 'good' | 'low_signal' | 'no_data'
  sourceLabel: string
}

type RawStage = 'deep' | 'rem' | 'light' | 'awake'

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * p)))
  return sorted[idx]
}

/**
 * Pure-math phone actigraphy sleep stage estimator (Cole-Kripke-inspired smoothing
 * + 90-minute ultradian sleep cycle prior).
 *
 * Honest signal-quality guard:
 * - If the phone was left off the mattress on a rigid surface (zero variance all night),
 *   returns `sensorQuality: 'low_signal'` with 0 stage minutes instead of fabricating fake stages.
 * - Otherwise classifies each 1-minute epoch into awake / light / deep / REM and scales
 *   cleanly to the full session duration.
 */
export function estimateSleepStagesFromEpochs(
  input: ActigraphyEstimateInput
): ActigraphyEstimateResult {
  const totalMin = Math.max(1, Math.round((input.endTimeMs - input.startTimeMs) / 60_000))
  const cleanEpochs = input.epochs
    .map((v) => (Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : 0))
    .slice(0, 960)

  if (cleanEpochs.length < 5 || totalMin < 15) {
    return {
      deepMin: 0,
      remMin: 0,
      lightMin: 0,
      awakeMin: 0,
      tossCount: 0,
      sensorQuality: 'no_data',
      sourceLabel: '陪睡時長紀錄',
    }
  }

  const sorted = [...cleanEpochs].sort((a, b) => a - b)
  const floor = percentile(sorted, 0.15)
  const p75 = percentile(sorted, 0.75)
  const maxVal = sorted[sorted.length - 1] ?? 0
  const spread = Math.max(0, maxVal - floor)

  // Rigid nightstand / zero vibration guard: never pretend we measured mattress movement
  if (maxVal < 1.5 && spread < 1.0) {
    return {
      deepMin: 0,
      remMin: 0,
      lightMin: 0,
      awakeMin: 0,
      tossCount: 0,
      sensorQuality: 'low_signal',
      sourceLabel: '陪睡時長紀錄（放床墊角邊可測翻身）',
    }
  }

  // Interior-window guard: bedtime put-down or morning pick-up spikes must not mask a rigid nightstand
  if (cleanEpochs.length >= 40) {
    const edgeTrim = Math.min(15, Math.floor(cleanEpochs.length * 0.12))
    const coreEpochs = cleanEpochs.slice(edgeTrim, cleanEpochs.length - edgeTrim)
    const coreSorted = [...coreEpochs].sort((a, b) => a - b)
    const coreFloor = percentile(coreSorted, 0.15)
    const coreMax = coreSorted[coreSorted.length - 1] ?? 0
    const coreSpread = Math.max(0, coreMax - coreFloor)
    const interiorActiveCount = coreEpochs.filter(
      (v) => v >= 1.5 && v - coreFloor >= 0.8
    ).length
    if (
      (coreMax < 1.5 && coreSpread < 1.0) ||
      (coreEpochs.length >= 90 && interiorActiveCount < 2)
    ) {
      return {
        deepMin: 0,
        remMin: 0,
        lightMin: 0,
        awakeMin: 0,
        tossCount: 0,
        sensorQuality: 'low_signal',
        sourceLabel: '陪睡時長紀錄（放床墊角邊可測翻身）',
      }
    }
  }

  const rel = cleanEpochs.map((v) => Math.max(0, v - floor))

  // 5-minute weighted Cole-Kripke-style smoothing kernel
  const smooth: number[] = rel.map((_, i) => {
    const at = (k: number) => rel[Math.min(rel.length - 1, Math.max(0, k))]
    return 0.1 * at(i - 2) + 0.2 * at(i - 1) + 0.4 * at(i) + 0.2 * at(i + 1) + 0.1 * at(i + 2)
  })

  // Count distinct toss/turn peaks (>= 3 min apart)
  const tossThreshold = Math.max(9, (p75 - floor) * 1.45)
  let tossCount = 0
  let lastTossIdx = -10
  for (let i = 0; i < rel.length; i++) {
    if (rel[i] >= tossThreshold && i - lastTossIdx >= 3) {
      tossCount++
      lastTossIdx = i
    }
  }

  const awakeThresh = Math.max(16, spread * 0.45)
  const deepThresh = Math.max(2.2, spread * 0.12)
  const remStillThresh = Math.max(3.8, spread * 0.2)

  const stages: RawStage[] = []
  let stillStreak = 0
  const n = smooth.length

  for (let i = 0; i < n; i++) {
    const val = smooth[i]
    const progress = n > 1 ? i / (n - 1) : 0
    const minuteMark = (i / Math.max(1, n)) * totalMin
    const cyclePhase = (minuteMark % 90) / 90

    if (val <= deepThresh) {
      stillStreak++
    } else {
      stillStreak = 0
    }

    // 1. Awake: strong movement or initial restless sleep latency
    if (val >= awakeThresh || (minuteMark < 12 && val >= 8)) {
      stages.push('awake')
      continue
    }

    // 2. REM window: muscle atonia (very still) at the tail of 90-min cycles, growing later in night
    const remWindowStart = progress >= 0.5 ? 0.68 : 0.78
    if (
      minuteMark >= 60 &&
      cyclePhase >= remWindowStart &&
      val <= remStillThresh &&
      stillStreak >= 2
    ) {
      stages.push('rem')
      continue
    }

    // 3. Deep sleep (N3): concentrated in the first half of the night during mid-cycle troughs
    const inPrimaryDeepWindow =
      progress <= 0.55 &&
      cyclePhase >= 0.2 &&
      cyclePhase < 0.65 &&
      stillStreak >= 6 &&
      val <= deepThresh
    const inLateDeepWindow =
      progress > 0.55 &&
      progress <= 0.78 &&
      cyclePhase >= 0.25 &&
      cyclePhase < 0.45 &&
      stillStreak >= 12 &&
      val <= deepThresh * 0.7
    if (inPrimaryDeepWindow || inLateDeepWindow) {
      stages.push('deep')
      continue
    }

    // 4. Default: Light sleep (N1/N2)
    stages.push('light')
  }

  let rawDeep = 0
  let rawRem = 0
  let rawLight = 0
  let rawAwake = 0
  for (const st of stages) {
    if (st === 'deep') rawDeep++
    else if (st === 'rem') rawRem++
    else if (st === 'awake') rawAwake++
    else rawLight++
  }

  const scale = totalMin / Math.max(1, n)
  const deepMin = Math.round(rawDeep * scale)
  const remMin = Math.round(rawRem * scale)
  const awakeMin = Math.round(rawAwake * scale)
  const lightMin = Math.max(0, totalMin - deepMin - remMin - awakeMin)

  return {
    deepMin,
    remMin,
    lightMin,
    awakeMin,
    tossCount,
    sensorQuality: 'good',
    sourceLabel: '手機翻身估算',
  }
}
