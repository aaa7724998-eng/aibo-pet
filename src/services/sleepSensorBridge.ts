import { Capacitor } from '@capacitor/core'
import {
  getNativeSleepSensorStatus,
  startNativeSleepSensor,
  stopNativeSleepSensor,
} from './backgroundBridge'

export interface SleepSensorLiveStatus {
  running: boolean
  mode: 'native' | 'web' | 'unavailable'
  epochCount: number
  latestLevel: number
}

// Web DeviceMotion fallback state (for mobile browsers / PWA)
let webRunning = false
let webEpochs: number[] = []
let webEpochStartMs = 0
let webSum = 0
let webCount = 0
let webPeak = 0
let webLatestLevel = 0
let webListener: ((ev: DeviceMotionEvent) => void) | null = null

function flushWebEpoch(force: boolean): void {
  if (webCount === 0 && !force) {
    webEpochStartMs = Date.now()
    return
  }
  if (webCount === 0) return
  const mean = webSum / webCount
  const score = Math.min(100, Math.round(mean * 22 + webPeak * 8))
  if (webEpochs.length < 960) webEpochs.push(score)
  webLatestLevel = score
  webEpochStartMs = Date.now()
  webSum = 0
  webCount = 0
  webPeak = 0
}

export async function startSleepSensorTracking(): Promise<SleepSensorLiveStatus> {
  if (Capacitor.isNativePlatform()) {
    const ok = await startNativeSleepSensor()
    return {
      running: ok,
      mode: ok ? 'native' : 'unavailable',
      epochCount: 0,
      latestLevel: 0,
    }
  }

  if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
    return { running: false, mode: 'unavailable', epochCount: 0, latestLevel: 0 }
  }

  try {
    const maybeReq = (
      DeviceMotionEvent as unknown as { requestPermission?: () => Promise<'granted' | 'denied'> }
    ).requestPermission
    if (typeof maybeReq === 'function') {
      const perm = await maybeReq()
      if (perm !== 'granted') {
        return { running: false, mode: 'unavailable', epochCount: 0, latestLevel: 0 }
      }
    }
  } catch {
    // ignore iOS permission errors outside user gesture
  }

  if (webListener) {
    window.removeEventListener('devicemotion', webListener)
  }

  webRunning = true
  webEpochs = []
  webEpochStartMs = Date.now()
  webSum = 0
  webCount = 0
  webPeak = 0
  webLatestLevel = 0

  webListener = (ev: DeviceMotionEvent) => {
    if (!webRunning) return
    const acc = ev.acceleration ?? ev.accelerationIncludingGravity
    if (!acc) return
    const x = acc.x ?? 0
    const y = acc.y ?? 0
    const z = acc.z ?? 0
    const hasLinear = ev.acceleration && (ev.acceleration.x !== null || ev.acceleration.y !== null)
    const mag = hasLinear
      ? Math.sqrt(x * x + y * y + z * z)
      : Math.abs(Math.sqrt(x * x + y * y + z * z) - 9.81)
    const cleanMag = mag < 0.02 ? 0 : mag
    webSum += cleanMag
    webCount++
    if (cleanMag > webPeak) webPeak = cleanMag

    if (Date.now() - webEpochStartMs >= 60_000) {
      flushWebEpoch(false)
    }
  }

  window.addEventListener('devicemotion', webListener)
  return { running: true, mode: 'web', epochCount: 0, latestLevel: 0 }
}

export async function stopSleepSensorTracking(): Promise<{
  epochs: number[]
  mode: 'native' | 'web' | 'unavailable'
}> {
  if (Capacitor.isNativePlatform()) {
    const res = await stopNativeSleepSensor()
    return { epochs: res?.epochs ?? [], mode: 'native' }
  }

  if (webListener && typeof window !== 'undefined') {
    window.removeEventListener('devicemotion', webListener)
    webListener = null
  }
  flushWebEpoch(true)
  webRunning = false
  const collected = [...webEpochs]
  webEpochs = []
  return { epochs: collected, mode: collected.length > 0 ? 'web' : 'unavailable' }
}

export async function getSleepSensorLiveStatus(): Promise<SleepSensorLiveStatus> {
  if (Capacitor.isNativePlatform()) {
    const res = await getNativeSleepSensorStatus()
    if (!res) return { running: false, mode: 'unavailable', epochCount: 0, latestLevel: 0 }
    return {
      running: res.running,
      mode: 'native',
      epochCount: res.epochCount,
      latestLevel: res.latestLevel,
    }
  }

  return {
    running: webRunning,
    mode: webRunning ? 'web' : 'unavailable',
    epochCount: webEpochs.length,
    latestLevel: webLatestLevel,
  }
}
