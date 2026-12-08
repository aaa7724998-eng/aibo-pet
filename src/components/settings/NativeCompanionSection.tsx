import { Bell, RefreshCw, Smartphone } from 'lucide-react'
import { triggerTestBackgroundAiPush } from '../../services/backgroundBridge'
import type { PetSettings } from '../../types/pet'
import type { NativeCompanionState } from './useNativeCompanion'

interface Props {
  settings: PetSettings
  native: NativeCompanionState
  onToast: (msg: string) => void
}

export function NativeCompanionSection({ settings, native, onToast }: Props) {
  const {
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
  } = native

  return (
    <div className="quota-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <Smartphone size={15} style={{ color: 'var(--accent)' }} />
        <span className="field-label">
          Android 原生陪伴（懸浮寵物・通知・更新）
        </span>
      </div>

      {isNative ? (
        <>
          <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
            <div>
              <div className="field-label">桌面懸浮小寵物</div>
              <div className="field-hint">
                {nativeStatus?.overlayRunning ? '正在桌面上陪著你' : '讓她爬到手機桌面邊緣陪你滑手機'}
              </div>
            </div>
            <button
              type="button"
              className={nativeStatus?.overlayRunning ? 'btn-secondary' : 'btn-primary'}
              style={{ padding: '6px 12px', fontSize: 12.5 }}
              onClick={() => void handleToggleOverlay()}
            >
              {nativeStatus?.overlayRunning ? '收起來' : '開啟'}
            </button>
          </div>

          {nativeStatus?.overlayRunning && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="chip-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                <button
                  type="button"
                  className={`chip-opt ${nativeStatus.overlayMode === 'live2d' ? 'selected' : ''}`}
                  onClick={() => void handleOverlayPref({ overlayMode: 'live2d' })}
                >
                  Live2D 動態
                </button>
                <button
                  type="button"
                  className={`chip-opt ${nativeStatus.overlayMode === 'orb' ? 'selected' : ''}`}
                  onClick={() => void handleOverlayPref({ overlayMode: 'orb' })}
                >
                  省電圓球
                </button>
              </div>
              <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {(['small', 'medium', 'large'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    className={`chip-opt ${nativeStatus.overlaySize === sz ? 'selected' : ''}`}
                    onClick={() => void handleOverlayPref({ overlaySize: sz })}
                  >
                    {sz === 'small' ? '小隻' : sz === 'medium' ? '適中' : '大隻'}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
            <div>
              <div className="field-label">每日溫柔定時通知</div>
              <div className="field-hint">12:15 / 21:00 / 23:30 依彼此默契自然傳短訊</div>
            </div>
            <input
              type="checkbox"
              checked={settings.notificationsEnabled}
              onChange={(e) => void handleToggleDailyNotif(e.target.checked)}
            />
          </div>

          <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
            <div>
              <div className="field-label">背景 AI 主動探班通知</div>
              <div className="field-hint">結合睡眠與天氣由 AI 寫一句短關心（同步彈懸浮泡泡）</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(nativeStatus?.bgAiEnabled)}
              onChange={(e) => void handleToggleBgAi(e.target.checked)}
            />
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}
              onClick={() => void handleTestNotif()}
            >
              <Bell size={13} /> 5 秒測試通知
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 12.5 }}
              onClick={() =>
                void triggerTestBackgroundAiPush().then(() =>
                  onToast('已預約 3 秒後發送 AI 探班通知')
                )
              }
            >
              測試 AI 探班
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}
              onClick={() => void handleCheckUpdate()}
              disabled={checkingUpdate}
            >
              <RefreshCw size={13} /> {checkingUpdate ? '檢查中…' : '檢查新版 APK'}
            </button>
          </div>

          {updateInfo?.hasUpdate && (
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleDownloadUpdate()}
              disabled={downloadPct !== null}
            >
              {downloadPct !== null
                ? `下載更新中 ${downloadPct >= 0 ? `${downloadPct}%` : '…'}`
                : `立即更新至 v${updateInfo.latestVersionName}`}
            </button>
          )}
        </>
      ) : (
        <span className="field-hint">
          目前為網頁版；安裝從 GitHub Releases 下載的 Android APK 後，即可啟用桌面懸浮小寵物、系統定時通知、背景 AI 探班、原生中文語音與 Health Connect 睡眠同步。
        </span>
      )}
    </div>
  )
}
