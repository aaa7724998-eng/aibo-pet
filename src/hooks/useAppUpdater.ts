import { useCallback, useEffect, useState } from 'react'
import { isNativeAndroid } from '../services/nativeBridge'
import {
  type AppUpdateInfo,
  checkNativeAppUpdate,
  downloadNativeAppUpdate,
} from '../services/updaterBridge'

export interface UseAppUpdaterResult {
  updateInfo: AppUpdateInfo | null
  dismissed: boolean
  downloading: boolean
  downloadPct: number
  dismiss: () => void
  startUpdate: () => Promise<string | null>
}

export function useAppUpdater(): UseAppUpdaterResult {
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null)
  const [dismissed, setDismissed] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [downloadPct, setDownloadPct] = useState(0)

  useEffect(() => {
    if (!isNativeAndroid()) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void checkNativeAppUpdate()
        .then((info) => {
          if (!cancelled && info?.hasUpdate) {
            setUpdateInfo(info)
          }
        })
        .catch(() => {
          // silent background check failure
        })
    }, 2500)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  const dismiss = useCallback(() => setDismissed(true), [])

  const startUpdate = useCallback(async (): Promise<string | null> => {
    if (!updateInfo || downloading) return null
    setDownloading(true)
    setDownloadPct(0)
    try {
      const res = await downloadNativeAppUpdate(
        updateInfo.apkUrl,
        updateInfo.sha256,
        (pct) => setDownloadPct(pct)
      )
      if (res.needsInstallPermission) {
        return '請先在系統設定允許「安裝未知應用程式」，再按一次更新'
      }
      return '正在開啟新版安裝畫面…'
    } catch (err) {
      return err instanceof Error ? err.message : '下載新版 APK 失敗'
    } finally {
      setDownloading(false)
    }
  }, [downloading, updateInfo])

  return {
    updateInfo,
    dismissed,
    downloading,
    downloadPct,
    dismiss,
    startUpdate,
  }
}
