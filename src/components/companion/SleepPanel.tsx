import { ExternalLink, MessageCircle, Moon, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { memo } from 'react'
import type { HealthConnectStatus } from '../../services/healthConnectBridge'
import {
  buildSleepChatMessage,
  formatSleepDuration,
  resolveSleepTrackingQuality,
} from '../../services/sleepService'
import type { SleepSession, SleepState, SoundscapeId } from '../../types/pet'
import { formatDayShort, formatTimeHHMM } from './helpers'
import { SleepStageBar } from './SleepStageBar'
import type { ManualSleepForm } from './useCompanionForms'

function getSleepSourceDisplay(s: SleepSession): string {
  if (s.sourceLabel) return s.sourceLabel
  if (s.source === 'health_connect') return 'Android 健康連線'
  if (s.source === 'companion') return '陪睡時長紀錄'
  return '手動補記'
}

export interface SleepPanelProps {
  form: ManualSleepForm
  petName: string
  sleep: SleepState
  hcStatus: HealthConnectStatus | null
  isNativeAndroid: boolean
  isSyncingHealth: boolean
  activeSound: SoundscapeId
  soundVolume: number
  onStartSleep: () => void
  onAddManualSleep: (hours: number, bedHour: number) => void
  onDeleteSleepSession: (id: string) => void
  onSyncHealthSleep: () => void
  onOpenHealthSettings: () => void
  onChangeSound: (id: SoundscapeId) => void
  onChangeSoundVolume: (vol: number) => void
  onDiscussInChat: (message: string) => void
  onClose: () => void
}

export const SleepPanel = memo(function SleepPanel({
  form,
  petName,
  sleep,
  hcStatus,
  isNativeAndroid,
  isSyncingHealth,
  activeSound,
  soundVolume,
  onStartSleep,
  onAddManualSleep,
  onDeleteSleepSession,
  onSyncHealthSleep,
  onOpenHealthSettings,
  onChangeSound,
  onChangeSoundVolume,
  onDiscussInChat,
  onClose,
}: SleepPanelProps) {
  const { showManualSleep, setShowManualSleep, manualHours, setManualHours, manualBedHour, setManualBedHour } = form
  const recent7 = sleep.sessions.slice(0, 7).reverse()
  const latestSleep = sleep.sessions[0] ?? null
  const latestQuality = latestSleep ? resolveSleepTrackingQuality(latestSleep) : null
  const avgSleepMin =
    sleep.sessions.length > 0
      ? Math.round(
          sleep.sessions.slice(0, 7).reduce((sum, s) => sum + s.durationMin, 0) /
            Math.min(7, sleep.sessions.length)
        )
      : 0

  return (
    <div className="care-section">
      {/* Android Health Connect Status & Stage Sync Card (Tier 1 Priority) */}
      {isNativeAndroid && (
        <div className="hc-status-card">
          <div className="hc-status-head">
            <span className="hc-status-title">
              {hcStatus?.granted
                ? '⭐ 優先來源：Android 健康連線（已授權・自動同步）'
                : hcStatus?.available
                  ? '⭐ 優先來源：Android 健康連線（尚未授權深眠／REM）'
                  : '⭐ 優先來源：尚未啟用 Android 健康連線'}
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 11.5, padding: '4px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={onOpenHealthSettings}
            >
              <ExternalLink size={12} /> 健康設定
            </button>
          </div>
          <div className="field-hint" style={{ marginTop: 4 }}>
            穿戴手錶（小米手環、Samsung Health、Fitbit、Garmin 等）的深眠／REM 紀錄永遠優先保留；若未戴手錶，陪睡模式會誠實依訊號紀錄。
          </div>
          <button
            type="button"
            className="btn-primary"
            style={{ marginTop: 10, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            onClick={onSyncHealthSleep}
            disabled={isSyncingHealth}
          >
            <RefreshCw size={14} className={isSyncingHealth ? 'spin-icon' : ''} />
            {isSyncingHealth
              ? '正在同步深眠／REM 資料…'
              : hcStatus?.granted
                ? '立即同步最近 7 天睡眠（手錶分期優先）'
                : '授權並同步手錶睡眠資料'}
          </button>
        </div>
      )}

      {/* Bedtime Sanctuary Launcher */}
      <div className="pomo-clock-card">
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
          🌙 晚安陪睡模式（時長陪伴・床墊輔助偵測）
        </div>
        <div className="field-hint">
          把手機放床頭只會誠實記錄「陪睡時長」，不亂編造睡眠分數；若放在床墊角邊（勿壓枕頭下），{petName} 會依翻身訊號輔助估算深淺眠。
          {!isNativeAndroid ? ' Android 版支援串接健康連線讀取手錶深眠與 REM。' : ''}
        </div>
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              onClose()
              onStartSleep()
            }}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Moon size={14} /> 晚安，陪我睡
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setShowManualSleep((v) => !v)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
          >
            <Plus size={14} /> 補記昨晚
          </button>
        </div>
      </div>

      {showManualSleep && (
        <div className="quota-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className="field-group">
            <label className="field-label" htmlFor="manual-sleep-hours">
              昨晚睡了幾小時（{manualHours.toFixed(1)} 小時）
            </label>
            <input
              id="manual-sleep-hours"
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={manualHours}
              onChange={(e) => setManualHours(Number(e.target.value))}
            />
          </div>
          <div className="field-group">
            <label className="field-label" htmlFor="manual-bed-hour">
              大約幾點入睡（{String(manualBedHour).padStart(2, '0')}:00）
            </label>
            <input
              id="manual-bed-hour"
              type="range"
              min={0}
              max={23}
              step={1}
              value={manualBedHour}
              onChange={(e) => setManualBedHour(Number(e.target.value))}
            />
          </div>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              onAddManualSleep(manualHours, manualBedHour)
              setShowManualSleep(false)
            }}
          >
            記下這筆睡眠
          </button>
        </div>
      )}

      {/* Latest Sleep Stage Spotlight */}
      {latestSleep && (
        <div className="sleep-spotlight-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
            <div>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                最近一次睡眠 · {formatDayShort(latestSleep.endTimeMs)} ({formatTimeHHMM(latestSleep.startTimeMs)} → {formatTimeHHMM(latestSleep.endTimeMs)})
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                {formatSleepDuration(latestSleep.durationMin)}
                {latestQuality === 'duration_only' ? (
                  <span className="sleep-score-chip">陪睡時長</span>
                ) : (
                  <span className="sleep-score-chip">{latestSleep.score} 分</span>
                )}
              </div>
            </div>
            <span className="sleep-source-badge">
              {latestQuality === 'wearable_stages' ? '⌚' : latestQuality === 'actigraphy' ? '📱' : '🌙'}{' '}
              {getSleepSourceDisplay(latestSleep)}
            </span>
          </div>

          {latestQuality === 'duration_only' ? (
            <div className="field-hint" style={{ marginTop: 6 }}>
              未偵測到翻身或手錶分期，僅記錄陪睡時長
            </div>
          ) : (
            <SleepStageBar session={latestSleep} />
          )}

          <button
            type="button"
            className="btn-secondary"
            style={{ marginTop: 10, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12.5 }}
            onClick={() => {
              onClose()
              onDiscussInChat(buildSleepChatMessage(latestSleep))
            }}
          >
            <MessageCircle size={14} /> 讓 {petName} 聊聊昨晚睡眠
          </button>
        </div>
      )}

      {recent7.length > 0 && (
        <div className="field-group">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <span className="field-label">近 7 次睡眠趨勢</span>
            <span className="field-hint">平均 {formatSleepDuration(avgSleepMin)}</span>
          </div>
          <div className="sleep-bars">
            {recent7.map((s) => {
              const pct = Math.max(18, Math.min(100, Math.round((s.durationMin / 600) * 100)))
              return (
                <div key={s.id} className="sleep-bar-col">
                  <span className="sleep-bar-val">{(s.durationMin / 60).toFixed(1)}h</span>
                  <div className="sleep-bar-track">
                    <div className="sleep-bar-fill" style={{ height: `${pct}%` }} />
                  </div>
                  <span className="sleep-bar-day">{formatDayShort(s.endTimeMs)}</span>
                </div>
              )
            })}
          </div>
          <div className="memory-list" style={{ marginTop: 6 }}>
            {sleep.sessions.slice(0, 6).map((s) => {
              const q = resolveSleepTrackingQuality(s)
              return (
                <div key={s.id} className="memory-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>
                        {formatDayShort(s.endTimeMs)} · {formatSleepDuration(s.durationMin)} ·{' '}
                        {q === 'duration_only' ? '陪睡時長' : `${s.score} 分`}
                      </div>
                      <div className="field-hint">
                        {formatTimeHHMM(s.startTimeMs)}–{formatTimeHHMM(s.endTimeMs)} · {getSleepSourceDisplay(s)}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="memory-del-btn"
                      onClick={() => onDeleteSleepSession(s.id)}
                      aria-label="刪除此筆睡眠紀錄"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                  <SleepStageBar session={s} />
                </div>
              )
            })}
          </div>
        </div>
      )}

      <div className="field-group">
        <span className="field-label">睡前白噪音（即時播放）</span>
        <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
          {(
            [
              ['off', '🔇 關閉'],
              ['rain', '🌧️ 細雨'],
              ['ocean', '🌊 微浪'],
              ['fireplace', '🔥 微火'],
              ['cozy', '🌙 暖音'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`chip-opt ${activeSound === id ? 'selected' : ''}`}
              onClick={() => onChangeSound(id)}
            >
              {label}
            </button>
          ))}
        </div>
        {activeSound !== 'off' && (
          <input
            type="range"
            min={0.05}
            max={0.85}
            step={0.05}
            value={soundVolume}
            onChange={(e) => onChangeSoundVolume(Number(e.target.value))}
            aria-label="白噪音音量"
            style={{ marginTop: 6 }}
          />
        )}
      </div>
    </div>
  )
})
