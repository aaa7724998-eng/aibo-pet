import { Capacitor, registerPlugin } from '@capacitor/core'
import type { SleepSession } from '../types/pet'
import { computeSleepScore } from './sleepService'

interface RawSleepRec {
  id: string
  startTimeMs: number
  endTimeMs: number
  durationMin: number
}

interface PetHealthConnectPluginInterface {
  checkStatus: () => Promise<{
    available: boolean
    status: 'available' | 'update_required' | 'unavailable'
    granted: boolean
    writeGranted?: boolean
  }>
  requestPermissions: () => Promise<{ granted: boolean; writeGranted?: boolean }>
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

export async function requestHealthConnectSleep(): Promise<{ granted: boolean; writeGranted: boolean }> {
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
  return list.map((raw) => ({
    id: raw.id || `hc_${raw.startTimeMs}`,
    startTimeMs: raw.startTimeMs,
    endTimeMs: raw.endTimeMs,
    durationMin: Math.max(1, Math.round(raw.durationMin)),
    score: computeSleepScore(raw.durationMin, raw.startTimeMs),
    source: 'companion',
  }))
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

export function mergeSleepSessions(existing: SleepSession[], incoming: SleepSession[]): SleepSession[] {
  const byMinute = new Map<string, SleepSession>()
  for (const s of existing) {
    byMinute.set(`${Math.round(s.startTimeMs / 60000)}`, s)
  }
  for (const s of incoming) {
    byMinute.set(`${Math.round(s.startTimeMs / 60000)}`, s)
  }
  return Array.from(byMinute.values())
    .sort((a, b) => b.endTimeMs - a.endTimeMs)
    .slice(0, 30)
}
