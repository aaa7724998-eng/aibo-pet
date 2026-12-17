import { Capacitor, registerPlugin } from '@capacitor/core'
import type { SleepSession } from '../types/pet'
import { computeSleepScore, resolveSleepTrackingQuality } from './sleepService'

interface RawSleepRec {
  id: string
  startTimeMs: number
  endTimeMs: number
  durationMin: number
  deepMin?: number
  remMin?: number
  lightMin?: number
  awakeMin?: number
  stagesCount?: number
  source?: string
  title?: string
}

interface PetHealthConnectPluginInterface {
  checkStatus: () => Promise<{
    available: boolean
    status: 'available' | 'update_required' | 'unavailable'
    granted: boolean
    readGranted?: boolean
    writeGranted?: boolean
  }>
  requestPermissions: () => Promise<{
    granted: boolean
    readGranted?: boolean
    writeGranted?: boolean
  }>
  openHealthConnectSettings: () => Promise<{ opened: boolean }>
  readSleepSessions: (opts: { days: number }) => Promise<{ sessions: RawSleepRec[] }>
  writeSleepSession: (opts: {
    startTimeMs: number
    endTimeMs: number
    notes?: string
  }) => Promise<{ written: boolean }>
}

const PetHealthConnect = registerPlugin<PetHealthConnectPluginInterface>('PetHealthConnect')

export interface HealthConnectStatus {
  isNative: boolean
  available: boolean
  status: 'available' | 'update_required' | 'unavailable' | 'web'
  granted: boolean
  writeGranted: boolean
}

export function formatSleepSourceLabel(pkg?: string): string {
  if (!pkg) return 'Android 健康連線'
  const lower = pkg.toLowerCase()
  if (lower.includes('aibopet')) return 'Aibo 陪睡寫入'
  if (lower.includes('mi.health') || lower.includes('xiaomi') || lower.includes('zepp')) {
    return '小米運動健康'
  }
  if (lower.includes('shealth') || lower.includes('samsung')) return 'Samsung Health'
  if (lower.includes('fitbit')) return 'Fitbit'
  if (lower.includes('garmin')) return 'Garmin'
  if (lower.includes('google.android.apps.fitness')) return 'Google Fit'
  if (lower.includes('oura')) return 'Oura'
  if (lower.includes('huawei')) return '華為運動健康'
  if (lower.includes('polar')) return 'Polar'
  if (lower.includes('withings')) return 'Withings'
  return 'Android 健康連線'
}

export async function getHealthConnectStatus(): Promise<HealthConnectStatus> {
  if (!Capacitor.isNativePlatform()) {
    return { isNative: false, available: false, status: 'web', granted: false, writeGranted: false }
  }
  try {
    const res = await PetHealthConnect.checkStatus()
    return {
      isNative: true,
      available: Boolean(res.available),
      status: res.status ?? 'unavailable',
      granted: Boolean(res.granted),
      writeGranted: Boolean(res.writeGranted),
    }
  } catch {
    return {
      isNative: true,
      available: false,
      status: 'unavailable',
      granted: false,
      writeGranted: false,
    }
  }
}

export async function requestHealthConnectSleep(): Promise<{
  granted: boolean
  writeGranted: boolean
}> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('Android 健康連線需在安裝後的 APK 中使用。')
  }
  const res = await PetHealthConnect.requestPermissions()
  return { granted: Boolean(res.granted), writeGranted: Boolean(res.writeGranted) }
}

export async function openHealthConnectApp(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  await PetHealthConnect.openHealthConnectSettings()
}

export async function syncHealthConnectSleep(days = 7): Promise<SleepSession[]> {
  if (!Capacitor.isNativePlatform()) return []
  const res = await PetHealthConnect.readSleepSessions({ days })
  const list = Array.isArray(res?.sessions) ? res.sessions : []
  return list.map((raw) => {
    const deepMin = Math.max(0, Math.round(Number(raw.deepMin) || 0))
    const remMin = Math.max(0, Math.round(Number(raw.remMin) || 0))
    const lightMin = Math.max(0, Math.round(Number(raw.lightMin) || 0))
    const awakeMin = Math.max(0, Math.round(Number(raw.awakeMin) || 0))
    const hasStages = deepMin + remMin + lightMin + awakeMin > 0
    const durationMin = Math.max(1, Math.round(raw.durationMin))
    const isSelfWritten = (raw.source ?? '').toLowerCase().includes('aibopet')

    return {
      id: raw.id || `hc_${raw.startTimeMs}`,
      startTimeMs: raw.startTimeMs,
      endTimeMs: raw.endTimeMs,
      durationMin,
      deepMin: hasStages ? deepMin : undefined,
      remMin: hasStages ? remMin : undefined,
      lightMin: hasStages ? lightMin : undefined,
      awakeMin: hasStages ? awakeMin : undefined,
      score: computeSleepScore(
        durationMin,
        raw.startTimeMs,
        hasStages ? { deepMin, remMin, lightMin, awakeMin } : undefined
      ),
      source: isSelfWritten ? 'companion' : 'health_connect',
      sourceLabel: formatSleepSourceLabel(raw.source),
      trackingQuality: hasStages ? 'wearable_stages' : 'duration_only',
    }
  })
}

export async function writeSleepToHealthConnect(
  startTimeMs: number,
  endTimeMs: number,
  notes?: string
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const res = await PetHealthConnect.writeSleepSession({ startTimeMs, endTimeMs, notes })
    return Boolean(res?.written)
  } catch {
    return false
  }
}

function sessionsOverlap(a: SleepSession, b: SleepSession): boolean {
  // Same sleep night if start times are within 45 min OR overlap covers >= 60% of shorter session
  if (Math.abs(a.startTimeMs - b.startTimeMs) <= 45 * 60_000) return true
  const overlapMs = Math.min(a.endTimeMs, b.endTimeMs) - Math.max(a.startTimeMs, b.startTimeMs)
  if (overlapMs <= 0) return false
  const minDurMs = Math.min(a.endTimeMs - a.startTimeMs, b.endTimeMs - b.startTimeMs)
  return overlapMs >= minDurMs * 0.6
}

function sleepRichness(s: SleepSession): number {
  const q = resolveSleepTrackingQuality(s)
  if (s.source === 'health_connect' && q === 'wearable_stages') return 30
  if (s.source === 'health_connect') return 16
  if (s.source === 'companion' && q === 'actigraphy') return 14
  if (s.source === 'companion') return 6
  return 4
}

/**
 * Merges incoming Health Connect sessions with existing local records.
 * When two sessions represent the same night, preserves the richer record
 * (wearable Health Connect stages > Health Connect duration > phone actigraphy > timer/manual).
 */
export function mergeSleepSessions(
  existing: SleepSession[],
  incoming: SleepSession[]
): SleepSession[] {
  const merged: SleepSession[] = [...existing]

  for (const inc of incoming) {
    const dupIdx = merged.findIndex((cur) => cur.id === inc.id || sessionsOverlap(cur, inc))
    if (dupIdx === -1) {
      merged.push(inc)
    } else {
      const cur = merged[dupIdx]
      if (sleepRichness(inc) >= sleepRichness(cur)) {
        merged[dupIdx] = inc
      }
    }
  }

  return merged.sort((a, b) => b.endTimeMs - a.endTimeMs).slice(0, 30)
}
