import { Capacitor, registerPlugin } from '@capacitor/core'

export interface AppUpdateInfo {
  hasUpdate: boolean
  currentVersionCode: number
  currentVersionName: string
  latestVersionCode: number
  latestVersionName: string
  apkUrl: string
  sha256: string
  notes: string
  publishedAt: string
}

interface PetUpdaterPluginInterface {
  getAppVersion: () => Promise<{ versionCode: number; versionName: string }>
  checkForUpdate: (opts?: { metaUrl?: string }) => Promise<AppUpdateInfo>
  downloadAndInstall: (opts?: {
    apkUrl?: string
    expectedSha256?: string
  }) => Promise<{ needsInstallPermission: boolean; started: boolean }>
  addListener: (
    eventName: 'downloadProgress',
    cb: (ev: { percent: number; downloadedMb: string; totalMb: string }) => void
  ) => Promise<{ remove: () => Promise<void> }>
}

const PetUpdater = registerPlugin<PetUpdaterPluginInterface>('PetUpdater')

export async function checkNativeAppUpdate(): Promise<AppUpdateInfo | null> {
  if (!Capacitor.isNativePlatform()) return null
  return PetUpdater.checkForUpdate()
}

export async function downloadNativeAppUpdate(
  apkUrl: string,
  expectedSha256: string,
  onProgress?: (pct: number) => void
): Promise<{ needsInstallPermission: boolean; started: boolean }> {
  if (!Capacitor.isNativePlatform()) {
    return { needsInstallPermission: false, started: false }
  }
  let removeFn: (() => Promise<void>) | null = null
  if (onProgress) {
    const handle = await PetUpdater.addListener('downloadProgress', (ev) => {
      onProgress(ev.percent)
    })
    removeFn = handle.remove
  }
  try {
    return await PetUpdater.downloadAndInstall({ apkUrl, expectedSha256 })
  } finally {
    if (removeFn) await removeFn()
  }
}
