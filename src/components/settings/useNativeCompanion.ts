import { useEffect, useState } from 'react'
import {
  getNativeBackgroundStatus,
  type NativeBackgroundStatus,
  type OverlayMode,
  type OverlaySize,
  requestOverlayAccess,
  setNativeBackgroundAi,
  startPetOverlay,
  stopPetOverlay,
  updatePetOverlayPrefs,
} from '../../services/backgroundBridge'
import {
  cancelDailyPetNotifications,
  isNativeAndroid,
  scheduleDailyPetNotifications,
  sendTestPetNotification,
} from '../../services/nativeBridge'
import {
  type AppUpdateInfo,
  checkNativeAppUpdate,
  downloadNativeAppUpdate,
} from '../../services/updaterBridge'
import type { PetProfile, PetSettings } from '../../types/pet'

interface Options {
  open: boolean
  pet: PetProfile
  onUpdateSettings: (patch: Partial<PetSettings>) => void
  onToast: (msg: string) => void
}

export interface NativeCompanionState {
  isNative: boolean
  nativeStatus: NativeBackgroundStatus | null
  updateInfo: AppUpdateInfo | null
  checkingUpdate: boolean
  downloadPct: number | null
  handleToggleDailyNotif: (enabled: boolean) => Promise<void>
  handleTestNotif: () => Promise<void>
  handleToggleOverlay: () => Promise<void>
  handleOverlayPref: (patch: {
    overlayMode?: OverlayMode
    overlaySize?: OverlaySize
    overlayAlpha?: number
  }) => Promise<void>
  handleToggleBgAi: (enabled: boolean) => Promise<void>
  handleCheckUpdate: () => Promise<void>
  handleDownloadUpdate: () => Promise<void>
}

export function useNativeCompanion({
  open,
  pet,
  onUpdateSettings,
  onToast,
}: Options): NativeCompanionState {
  const [nativeStatus, setNativeStatus] = useState<NativeBackgroundStatus | null>(null)
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [downloadPct, setDownloadPct] = useState<number | null>(null)
  const isNative = isNativeAndroid()

  useEffect(() => {
    if (!open || !isNative) return
    void getNativeBackgroundStatus().then(setNativeStatus)
  }, [open, isNative])

  const handleToggleDailyNotif = async (enabled: boolean) => {
    onUpdateSettings({ notificationsEnabled: enabled })
    if (!isNative) return
    if (enabled) {
      const res = await scheduleDailyPetNotifications(pet.name, pet.bond)
      onToast(res.message)
    } else {
      await cancelDailyPetNotifications()
      onToast('已暫停每日定時通知')
    }
  }

  const handleTestNotif = async () => {
    const res = await sendTestPetNotification(pet.name, pet.bond)
    onToast(res.message)
  }

  const handleToggleOverlay = async () => {
    try {
      if (nativeStatus?.overlayRunning) {
        await stopPetOverlay()
        onToast('已收起桌面懸浮小寵物')
      } else {
        if (!nativeStatus?.canDrawOverlay) {
          const perm = await requestOverlayAccess()
          if (!perm.granted) {
            onToast('請在系統設定開啟「顯示在其他應用程式上層」後再點一次')
            return
          }
        }
        await startPetOverlay()
        onToast(`✨ ${pet.name} 已爬到你的手機桌面上了`)
      }
      setNativeStatus(await getNativeBackgroundStatus())
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作懸浮寵物失敗')
    }
  }

  const handleOverlayPref = async (patch: {
    overlayMode?: OverlayMode
    overlaySize?: OverlaySize
    overlayAlpha?: number
  }) => {
    await updatePetOverlayPrefs(patch)
    setNativeStatus(await getNativeBackgroundStatus())
  }

  const handleToggleBgAi = async (enabled: boolean) => {
    await setNativeBackgroundAi(enabled)
    setNativeStatus(await getNativeBackgroundStatus())
    onToast(enabled ? '已開啟背景 AI 溫柔探班通知' : '已關閉背景 AI 探班')
  }

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true)
    try {
      const info = await checkNativeAppUpdate()
      setUpdateInfo(info)
      if (info) {
        onToast(
          info.hasUpdate
            ? `發現新版本 v${info.latestVersionName}！`
            : `目前已經是最新版 (v${info.currentVersionName})`
        )
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '檢查更新失敗')
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleDownloadUpdate = async () => {
    if (!updateInfo) return
    setDownloadPct(0)
    try {
      const res = await downloadNativeAppUpdate(updateInfo.apkUrl, updateInfo.sha256, (pct) => {
        setDownloadPct(pct)
      })
      if (res.needsInstallPermission) {
        onToast('請允許安裝未知來源應用程式後再點一次更新')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '下載更新失敗')
    } finally {
      setDownloadPct(null)
    }
  }

  return {
    isNative,
    nativeStatus,
    updateInfo,
    checkingUpdate,
    downloadPct,
    handleToggleDailyNotif,
    handleTestNotif,
    handleToggleOverlay,
    handleOverlayPref,
    handleToggleBgAi,
    handleCheckUpdate,
    handleDownloadUpdate,
  }
}
