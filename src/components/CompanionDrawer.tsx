import {
  CloudSun,
  Droplets,
  Gamepad2,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Timer,
  Trash2,
  X,
} from 'lucide-react'
import { useState } from 'react'
import { formatMMSS } from '../services/companionCare'
import { formatSleepDuration } from '../services/sleepService'
import { TAIWAN_CITIES } from '../services/weatherService'
import type {
  ExpressionId,
  HydrationState,
  PomodoroState,
  SleepState,
  SoundscapeId,
  WeatherState,
} from '../types/pet'
import { GomokuBoard } from './GomokuBoard'

interface CompanionDrawerProps {
  open: boolean
  onClose: () => void
  petName: string
  bond: number
  weather: WeatherState
  isRefreshingWeather: boolean
  onRefreshWeatherGps: () => void
  onSelectCity: (city: string) => void
  onChangeAccessoryMode: (mode: WeatherState['accessoryMode']) => void
  hydration: HydrationState
  onLogWater: (ml: number) => void
  pomodoro: PomodoroState
  pomoRunning: boolean
  pomoSecondsLeft: number
  onStartPausePomo: () => void
  onResetPomo: () => void
  onSelectPomoMinutes: (min: number) => void
  sleep: SleepState
  onStartSleep: () => void
  onAddManualSleep: (hours: number, bedHour: number) => void
  onDeleteSleepSession: (id: string) => void
  isNativeAndroid: boolean
  isSyncingHealth: boolean
  onSyncHealthSleep: () => void
  activeSound: SoundscapeId
  soundVolume: number
  onChangeSound: (id: SoundscapeId) => void
  onChangeSoundVolume: (vol: number) => void
  onGomokuReact: (banter: string, expression: ExpressionId) => void
  onGomokuComplete: (winner: 'user' | 'aibo' | 'draw') => void
}

type CareTab = 'sleep' | 'focus' | 'water' | 'weather' | 'gomoku'

function formatDayShort(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export function CompanionDrawer({
  open,
  onClose,
  petName,
  bond,
  weather,
  isRefreshingWeather,
  onRefreshWeatherGps,
  onSelectCity,
  onChangeAccessoryMode,
  hydration,
  onLogWater,
  pomodoro,
  pomoRunning,
  pomoSecondsLeft,
  onStartPausePomo,
  onResetPomo,
  onSelectPomoMinutes,
  sleep,
  onStartSleep,
  onAddManualSleep,
  onDeleteSleepSession,
  isNativeAndroid,
  isSyncingHealth,
  onSyncHealthSleep,
  activeSound,
  soundVolume,
  onChangeSound,
  onChangeSoundVolume,
  onGomokuReact,
  onGomokuComplete,
}: CompanionDrawerProps) {
  const [tab, setTab] = useState<CareTab>('sleep')
  const [showManualSleep, setShowManualSleep] = useState(false)
  const [manualHours, setManualHours] = useState(7.5)
  const [manualBedHour, setManualBedHour] = useState(23)

  if (!open) return null

  const waterPct = Math.min(100, Math.round((hydration.todayMl / Math.max(1, hydration.goalMl)) * 100))
  const recent7 = sleep.sessions.slice(0, 7).reverse()
  const avgSleepMin =
    sleep.sessions.length > 0
      ? Math.round(
          sleep.sessions.slice(0, 7).reduce((sum, s) => sum + s.durationMin, 0) /
            Math.min(7, sleep.sessions.length)
        )
      : 0

  return (
    <div className="overlay-backdrop drawer-mode sheet-backdrop" onClick={onClose}>
      <aside className="drawer-panel bottom-sheet-panel" onClick={(e) => e.stopPropagation()} aria-label="小窩陪伴工具">
        <div className="modal-sheet-grip" aria-hidden="true" />
        <div className="panel-header">
          <h2 className="panel-title">小窩陪伴</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="care-tabs five-cols">
          <button
            type="button"
            className={`care-tab-btn ${tab === 'sleep' ? 'active' : ''}`}
            onClick={() => setTab('sleep')}
          >
            <Moon size={13} /> 睡眠
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'focus' ? 'active' : ''}`}
            onClick={() => setTab('focus')}
          >
            <Timer size={13} /> 專注
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'water' ? 'active' : ''}`}
            onClick={() => setTab('water')}
          >
            <Droplets size={13} /> 喝水
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'weather' ? 'active' : ''}`}
            onClick={() => setTab('weather')}
          >
            <CloudSun size={13} /> 天氣
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'gomoku' ? 'active' : ''}`}
            onClick={() => setTab('gomoku')}
          >
            <Gamepad2 size={13} /> 下棋
          </button>
        </div>

        <div className="panel-body">
          {tab === 'sleep' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  🌙 晚安陪睡模式
                </div>
                <div className="field-hint">
                  進入低亮度暖暗星空畫面，{petName} 會安靜陪著你入睡並記錄睡眠時長。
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
                  {isNativeAndroid && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={onSyncHealthSleep}
                      disabled={isSyncingHealth}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      <RefreshCw size={13} /> {isSyncingHealth ? '同步中…' : '同步健康睡眠'}
                    </button>
                  )}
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

              {recent7.length > 0 && (
                <div className="field-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span className="field-label">近 7 次睡眠紀錄</span>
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
                  <div className="memory-list" style={{ marginTop: 4 }}>
                    {sleep.sessions.slice(0, 5).map((s) => (
                      <div key={s.id} className="memory-item">
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            {formatDayShort(s.endTimeMs)} · {formatSleepDuration(s.durationMin)}
                          </div>
                          <div className="field-hint">
                            睡眠分數 {s.score} 分 · {s.source === 'companion' ? '陪睡計時' : '手動補記'}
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
                    ))}
                  </div>
                </div>
              )}

              <div className="field-group">
                <span className="field-label">睡前白噪音（即時播放）</span>
                <div className="chip-grid">
                  {(
                    [
                      ['off', '🔇 關閉'],
                      ['rain', '🌧️ 細雨'],
                      ['ocean', '🌊 微浪'],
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
          )}

          {tab === 'focus' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div className="pomo-time">{formatMMSS(pomoSecondsLeft)}</div>
                <div className="field-hint">
                  {pomoRunning
                    ? '她正安靜趴在旁邊陪你專心'
                    : `今天已一起專注 ${pomodoro.todaySessions} 次（${pomodoro.todayMinutes} 分）`}
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={onStartPausePomo}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    {pomoRunning ? <Pause size={15} /> : <Play size={15} />}
                    {pomoRunning ? '暫停' : '開始陪讀'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onResetPomo}
                    aria-label="重設時間"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">專注時長</span>
                <div className="chip-grid">
                  {[15, 25, 45].map((min) => (
                    <button
                      key={min}
                      type="button"
                      className={`chip-opt ${pomodoro.focusPresetMin === min ? 'selected' : ''}`}
                      onClick={() => onSelectPomoMinutes(min)}
                      disabled={pomoRunning}
                    >
                      {min} 分鐘
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'water' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div className="pomo-time" style={{ fontSize: 28 }}>
                  {hydration.todayMl}{' '}
                  <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}>
                    / {hydration.goalMl} ml
                  </span>
                </div>
                <div className="bond-track" style={{ marginTop: 10 }}>
                  <div className="bond-fill" style={{ width: `${waterPct}%` }} />
                </div>
                <div className="field-hint" style={{ marginTop: 8 }}>
                  今天喝了 {hydration.cupsToday} 杯水（{waterPct}%）
                </div>
              </div>

              <div className="chip-grid">
                <button type="button" className="btn-secondary" onClick={() => onLogWater(200)}>
                  🥤 +200 ml
                </button>
                <button type="button" className="btn-primary" onClick={() => onLogWater(350)}>
                  💧 +350 ml
                </button>
                <button type="button" className="btn-secondary" onClick={() => onLogWater(500)}>
                  🍶 +500 ml
                </button>
              </div>
            </div>
          )}

          {tab === 'weather' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                {weather.current ? (
                  <>
                    <div style={{ fontSize: 30, lineHeight: 1.2 }}>
                      {weather.current.emoji} {Math.round(weather.current.temperatureC)}°C
                    </div>
                    <div style={{ fontWeight: 600, marginTop: 4 }}>
                      {weather.current.city} · {weather.current.conditionLabel}
                    </div>
                    <div className="field-hint" style={{ marginTop: 4 }}>
                      降雨機率 {weather.current.precipProbPct}%（只在下雨或聊到天氣時才悄悄告訴她）
                    </div>
                  </>
                ) : (
                  <div className="field-hint">還沒感應目前天氣，點下方按鈕定位或選城市即可。</div>
                )}

                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={onRefreshWeatherGps}
                  disabled={isRefreshingWeather}
                >
                  <RefreshCw size={14} /> {isRefreshingWeather ? '感應中…' : '定位更新天氣'}
                </button>
              </div>

              <div className="field-group">
                <span className="field-label">快速切換城市</span>
                <div className="chip-grid">
                  {TAIWAN_CITIES.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`chip-opt ${weather.current?.city === c.name ? 'selected' : ''}`}
                      onClick={() => onSelectCity(c.name)}
                      disabled={isRefreshingWeather}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">舞台小配件</span>
                <div className="chip-grid">
                  {(
                    [
                      ['auto', '✨ 跟隨天氣'],
                      ['umbrella', '☂️ 透明雨傘'],
                      ['sunglasses', '🕶️ 小墨鏡'],
                      ['none', '不戴配件'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`chip-opt ${weather.accessoryMode === mode ? 'selected' : ''}`}
                      onClick={() => onChangeAccessoryMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'gomoku' && (
            <GomokuBoard
              petName={petName}
              bond={bond}
              onPetReact={onGomokuReact}
              onGameComplete={onGomokuComplete}
            />
          )}
        </div>
      </aside>
    </div>
  )
}
