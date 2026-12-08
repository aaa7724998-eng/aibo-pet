import { Capacitor, registerPlugin } from '@capacitor/core'

export type OverlayMode = 'live2d' | 'orb'
export type OverlaySize = 'small' | 'medium' | 'large'

export interface NativeBackgroundStatus {
  isNative: boolean
  canDrawOverlay: boolean
  overlayRunning: boolean
  bgAiEnabled: boolean
  lastAiPushText: string
  overlayMode: OverlayMode
  overlaySize: OverlaySize
  overlayAlpha: number
}

interface PetBackgroundPluginInterface {
  getStatus: () => Promise<Omit<NativeBackgroundStatus, 'isNative'>>
  updateOverlayPrefs: (opts: {
    overlayMode?: OverlayMode
    overlaySize?: OverlaySize
    overlayAlpha?: number
  }) => Promise<{ overlayMode: OverlayMode; overlaySize: OverlaySize; overlayAlpha: number }>
  syncConfig: (opts: {
    petName: string
    ownerName: string
    bondStage: string
    bondLevel: number
    provider: string
    apiKey: string
    model: string
    baseUrl: string
    weatherHint: string
    sleepHint: string
    resonanceTopic?: string
  }) => Promise<{ synced: boolean }>
  consumePendingOverlayActions: () => Promise<{ snackCount: number; petCount: number }>
  requestOverlayPermission: () => Promise<{ granted: boolean; openedSettings?: boolean }>
  startOverlay: () => Promise<{ running: boolean }>
  stopOverlay: () => Promise<{ running: boolean }>
  scheduleBackgroundAi: (opts: {
    enabled: boolean
    morningHour?: number
    nightHour?: number
  }) => Promise<{ enabled: boolean }>
  triggerTestBackgroundAi: () => Promise<{ queued: boolean }>
  scheduleDailyNotifications: (opts: {
    items: Array<{ id: number; hour: number; minute: number; title: string; body: string }>
  }) => Promise<{ scheduled: boolean }>
  cancelDailyNotifications: () => Promise<{ cancelled: boolean }>
  scheduleTestNotification: (opts: {
    title: string
    body: string
    delayMs?: number
  }) => Promise<{ scheduled: boolean }>
  scheduleOneShotNotification: (opts: {
    id: number
    title: string
    body: string
    delayMs: number
  }) => Promise<{ scheduled: boolean }>
  cancelOneShotNotification: (opts: { id: number }) => Promise<{ cancelled: boolean }>
  getCurrentLocation: () => Promise<{ lat: number; lon: number; accuracy?: number }>
  exportImageFile: (opts: {
    filename: string
    base64: string
    share?: boolean
  }) => Promise<{ savedPath: string; shared: boolean }>
  exportTextFile: (opts: {
    filename: string
    content: string
    mimeType?: string
    share?: boolean
  }) => Promise<{ savedPath: string; shared: boolean }>
  speakTts: (opts: { text: string; rate?: number; pitch?: number }) => Promise<{ ok: boolean }>
  stopTts: () => Promise<{ stopped: boolean }>
  openNavigation: (opts: {
    destination: string
    lat?: number
    lon?: number
    mode?: 'driving' | 'walking' | 'two_wheeler'
    startCopilotOverlay?: boolean
  }) => Promise<{ launched: boolean; via: 'native_maps' | 'native_geo' | 'web'; copilotStarted?: boolean }>
  fetchPublicText: (opts: { url: string }) => Promise<{ ok: boolean; status: number; text: string }>
  startSleepSensor: () => Promise<{ running: boolean; error?: string }>
  stopSleepSensor: () => Promise<{
    running: boolean
    epochs: number[]
    startedAt: number
    sensorName: string
  }>
  getSleepSensorStatus: () => Promise<{
    running: boolean
    epochCount: number
    latestLevel: number
    epochs: number[]
    sensorName: string
  }>
  addListener: (
    eventName: 'ttsState',
    cb: (ev: { speaking: boolean }) => void
  ) => Promise<{ remove: () => Promise<void> }>
}

const PetBackground = registerPlugin<PetBackgroundPluginInterface>('PetBackground')

export async function getNativeBackgroundStatus(): Promise<NativeBackgroundStatus> {
  if (!Capacitor.isNativePlatform()) {
    return {
      isNative: false,
      canDrawOverlay: false,
      overlayRunning: false,
      bgAiEnabled: false,
      lastAiPushText: '',
      overlayMode: 'live2d',
      overlaySize: 'medium',
      overlayAlpha: 100,
    }
  }
  try {
    const res = await PetBackground.getStatus()
    return { isNative: true, ...res }
  } catch {
    return {
      isNative: true,
      canDrawOverlay: false,
      overlayRunning: false,
      bgAiEnabled: false,
      lastAiPushText: '',
      overlayMode: 'live2d',
      overlaySize: 'medium',
      overlayAlpha: 100,
    }
  }
}

export async function syncNativePetConfig(opts: {
  petName: string
  ownerName: string
  bondStage: string
  bondLevel: number
  provider: string
  apiKey: string
  model: string
  baseUrl: string
  weatherHint: string
  sleepHint: string
  resonanceTopic?: string
}): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await PetBackground.syncConfig(opts)
  } catch {
    // ignore
  }
}

export async function consumePendingOverlayInteractions(): Promise<{
  snackCount: number
  petCount: number
}> {
  if (!Capacitor.isNativePlatform()) return { snackCount: 0, petCount: 0 }
  try {
    const res = await PetBackground.consumePendingOverlayActions()
    return {
      snackCount: Number(res?.snackCount ?? 0),
      petCount: Number(res?.petCount ?? 0),
    }
  } catch {
    return { snackCount: 0, petCount: 0 }
  }
}

export async function requestOverlayAccess(): Promise<{ granted: boolean; openedSettings?: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    throw new Error('桌面懸浮小寵物需在 Android App 中使用。')
  }
  return PetBackground.requestOverlayPermission()
}

export async function startPetOverlay(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.startOverlay()
  return Boolean(res?.running)
}

export async function stopPetOverlay(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.stopOverlay()
  return !res?.running
}

export async function updatePetOverlayPrefs(opts: {
  overlayMode?: OverlayMode
  overlaySize?: OverlaySize
  overlayAlpha?: number
}) {
  if (!Capacitor.isNativePlatform()) return null
  return PetBackground.updateOverlayPrefs(opts)
}

export async function setNativeBackgroundAi(enabled: boolean): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.scheduleBackgroundAi({ enabled, morningHour: 8, nightHour: 22 })
  return Boolean(res?.enabled)
}

export async function triggerTestBackgroundAiPush(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.triggerTestBackgroundAi()
  return Boolean(res?.queued)
}

export async function scheduleNativeDailyNotifications(
  items: Array<{ id: number; hour: number; minute: number; title: string; body: string }>
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.scheduleDailyNotifications({ items })
  return Boolean(res?.scheduled)
}

export async function cancelNativeDailyNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await PetBackground.cancelDailyNotifications()
  } catch {
    // ignore
  }
}

export async function scheduleNativeTestNotification(
  title: string,
  body: string,
  delayMs = 5000
): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  const res = await PetBackground.scheduleTestNotification({ title, body, delayMs })
  return Boolean(res?.scheduled)
}

export async function speakNativeTts(text: string, rate = 1.04, pitch = 1.1): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const res = await PetBackground.speakTts({ text, rate, pitch })
    return Boolean(res?.ok)
  } catch {
    return false
  }
}

export async function stopNativeTts(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await PetBackground.stopTts()
  } catch {
    // ignore
  }
}

export async function subscribeNativeTtsState(
  cb: (speaking: boolean) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) return () => {}
  try {
    const handle = await PetBackground.addListener('ttsState', (ev) => cb(Boolean(ev?.speaking)))
    return () => {
      void handle.remove()
    }
  } catch {
    return () => {}
  }
}

export async function exportBackupNativeOrWeb(filename: string, content: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await PetBackground.exportTextFile({
      filename,
      content,
      mimeType: 'application/json',
      share: true,
    })
    return `已匯出至 ${res.savedPath}`
  }

  const blob = new Blob([content], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
  return '已下載備份檔（不含 API Key）'
}

export async function scheduleTripReturnNotification(
  title: string,
  body: string,
  delayMs: number
): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await PetBackground.scheduleOneShotNotification({
      id: 8201,
      title,
      body,
      delayMs: Math.max(5000, Math.round(delayMs)),
    })
  } catch {
    // ignore
  }
}

export async function cancelTripReturnNotification(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await PetBackground.cancelOneShotNotification({ id: 8201 })
  } catch {
    // ignore
  }
}

export async function exportPostcardImageNativeOrWeb(
  filename: string,
  dataUrl: string
): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    const res = await PetBackground.exportImageFile({
      filename,
      base64: dataUrl,
      share: true,
    })
    return `已儲存至 ${res.savedPath}`
  }

  const a = document.createElement('a')
  a.href = dataUrl
  a.download = filename
  a.click()
  return '已下載明信片圖片'
}

export async function getNativeLocation(): Promise<{
  lat: number
  lon: number
  accuracy?: number
} | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await PetBackground.getCurrentLocation()
    if (typeof res?.lat === 'number' && typeof res?.lon === 'number') {
      return { lat: res.lat, lon: res.lon, accuracy: res.accuracy }
    }
    return null
  } catch {
    return null
  }
}

export async function openNativeNavigation(opts: {
  destination: string
  lat?: number
  lon?: number
  mode?: 'driving' | 'walking' | 'two_wheeler'
  startCopilotOverlay?: boolean
}): Promise<{
  launched: boolean
  via: 'native_maps' | 'native_geo' | 'web'
  copilotStarted?: boolean
} | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    return await PetBackground.openNavigation(opts)
  } catch {
    return null
  }
}

export async function fetchNativePublicText(url: string): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await PetBackground.fetchPublicText({ url })
    return res?.ok && res.text ? res.text : null
  } catch {
    return null
  }
}

export async function startNativeSleepSensor(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false
  try {
    const res = await PetBackground.startSleepSensor()
    return Boolean(res?.running)
  } catch {
    return false
  }
}

export async function stopNativeSleepSensor(): Promise<{
  epochs: number[]
  startedAt: number
  sensorName: string
} | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await PetBackground.stopSleepSensor()
    return {
      epochs: Array.isArray(res?.epochs) ? res.epochs.map((n) => Number(n) || 0) : [],
      startedAt: Number(res?.startedAt ?? 0),
      sensorName: res?.sensorName ?? '',
    }
  } catch {
    return null
  }
}

export async function getNativeSleepSensorStatus(): Promise<{
  running: boolean
  epochCount: number
  latestLevel: number
  epochs: number[]
  sensorName: string
} | null> {
  if (!Capacitor.isNativePlatform()) return null
  try {
    const res = await PetBackground.getSleepSensorStatus()
    return {
      running: Boolean(res?.running),
      epochCount: Number(res?.epochCount ?? 0),
      latestLevel: Number(res?.latestLevel ?? 0),
      epochs: Array.isArray(res?.epochs) ? res.epochs.map((n) => Number(n) || 0) : [],
      sensorName: res?.sensorName ?? '',
    }
  } catch {
    return null
  }
}
