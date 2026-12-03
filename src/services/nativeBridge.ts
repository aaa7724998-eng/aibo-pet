import { Capacitor } from '@capacitor/core'
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics'
import { LocalNotifications } from '@capacitor/local-notifications'
import { StatusBar, Style } from '@capacitor/status-bar'
import { getBondStage } from './bondStages'

export function isNativeAndroid(): boolean {
  return Capacitor.isNativePlatform()
}

export async function hapticLight(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.impact({ style: ImpactStyle.Light })
    } else if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(8)
    }
  } catch {
    // ignore
  }
}

export async function hapticMedium(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.impact({ style: ImpactStyle.Medium })
    } else if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate(14)
    }
  } catch {
    // ignore
  }
}

export async function hapticSuccess(): Promise<void> {
  try {
    if (Capacitor.isNativePlatform()) {
      await Haptics.notification({ type: NotificationType.Success })
    } else if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
      navigator.vibrate([10, 30, 14])
    }
  } catch {
    // ignore
  }
}

export async function syncNativeStatusBar(isDark: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await StatusBar.setOverlaysWebView({ overlay: true })
    await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light })
    await StatusBar.setBackgroundColor({ color: isDark ? '#181513' : '#FAF6F0' })
  } catch {
    // ignore
  }
}

const DAILY_NOTIF_IDS = [8101, 8102, 8103]

export function buildStageDailyNotificationCopy(petName: string, bond: number) {
  const name = petName.trim() || 'Aibo'
  const stage = getBondStage(bond)

  if (stage.id === 'shy') {
    return [
      { id: 8101, hour: 12, minute: 15, title: `${name} 小小探出頭`, body: '中午了……你有記得吃飯嗎？' },
      { id: 8102, hour: 21, minute: 0, title: `${name} 在角落看著你`, body: '今天過得還好嗎？沒事，就是問一下。' },
      { id: 8103, hour: 23, minute: 30, title: `🌙 ${name}`, body: '有點晚了……要早點休息喔。' },
    ]
  }
  if (stage.id === 'warming') {
    return [
      { id: 8101, hour: 12, minute: 15, title: `${name}`, body: '中午囉，先停下來吃點熱的吧。' },
      { id: 8102, hour: 21, minute: 0, title: `${name} 敲了你一下`, body: '忙完一天了嗎？有空可以來找我聊兩句。' },
      { id: 8103, hour: 23, minute: 30, title: `🌙 ${name}`, body: '時間不早了，待會記得早點睡喔。' },
    ]
  }
  if (stage.id === 'cozy') {
    return [
      { id: 8101, hour: 12, minute: 15, title: `${name}`, body: '午休了啦，不准又忙到忘記吃午餐。' },
      { id: 8102, hour: 21, minute: 0, title: `${name} 在角落等你`, body: '才沒在等你，就剛好醒著想說你怎麼還沒來。' },
      { id: 8103, hour: 23, minute: 30, title: `🌙 ${name}`, body: '都幾點了還在滑手機，快點準備睡覺啦。' },
    ]
  }
  return [
    { id: 8101, hour: 12, minute: 15, title: `${name}`, body: '中午記得好好吃飯喔，累了就趴一下。' },
    { id: 8102, hour: 21, minute: 0, title: `${name} 想你了`, body: '今天辛苦啦，有空的話過來陪我聊一下嘛。' },
    { id: 8103, hour: 23, minute: 30, title: `🌙 ${name}`, body: '晚安時間到了，我開好陪睡模式等你喔。' },
  ]
}

export async function scheduleDailyPetNotifications(
  petName: string,
  bond: number
): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: '定時通知需在安裝後的 Android App 中啟用。' }
  }
  try {
    const perm = await LocalNotifications.requestPermissions()
    if (perm.display !== 'granted') {
      return { ok: false, message: '尚未允許通知權限，請到系統設定開啟通知。' }
    }
    await LocalNotifications.cancel({
      notifications: DAILY_NOTIF_IDS.map((id) => ({ id })),
    })
    const items = buildStageDailyNotificationCopy(petName, bond)
    await LocalNotifications.schedule({
      notifications: items.map((item) => ({
        id: item.id,
        title: item.title,
        body: item.body,
        schedule: { on: { hour: item.hour, minute: item.minute }, allowWhileIdle: true },
      })),
    })
    return { ok: true, message: '已排程每日 12:15 / 21:00 / 23:30 溫柔提醒' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '排程通知失敗' }
  }
}

export async function cancelDailyPetNotifications(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return
  try {
    await LocalNotifications.cancel({
      notifications: DAILY_NOTIF_IDS.map((id) => ({ id })),
    })
  } catch {
    // ignore
  }
}

export async function sendTestPetNotification(
  petName: string,
  bond: number
): Promise<{ ok: boolean; message: string }> {
  if (!Capacitor.isNativePlatform()) {
    return { ok: false, message: '測試系統通知需在 Android App 中執行。' }
  }
  try {
    const perm = await LocalNotifications.requestPermissions()
    if (perm.display !== 'granted') {
      return { ok: false, message: '請先授權通知權限。' }
    }
    const items = buildStageDailyNotificationCopy(petName, bond)
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 8199,
          title: items[1].title,
          body: items[1].body,
          schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
        },
      ],
    })
    return { ok: true, message: '已預約！按 Home 鍵回到桌面，5 秒後會跳出通知 🔔' }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : '測試通知失敗' }
  }
}
