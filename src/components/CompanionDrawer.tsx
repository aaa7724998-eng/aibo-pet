import { CloudSun, Droplets, Moon, Pause, Play, RefreshCw, RotateCcw, Timer, X } from 'lucide-react'
import { useState } from 'react'
import { formatMMSS } from '../services/companionCare'
import { TAIWAN_CITIES } from '../services/weatherService'
import type { HydrationState, PomodoroState, SoundscapeId, WeatherState } from '../types/pet'

interface CompanionDrawerProps {
  open: boolean
  onClose: () => void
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
  activeSound: SoundscapeId
  soundVolume: number
  onChangeSound: (id: SoundscapeId) => void
  onChangeSoundVolume: (vol: number) => void
}

type CareTab = 'focus' | 'weather' | 'water' | 'sleep'

export function CompanionDrawer({
  open,
  onClose,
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
  activeSound,
  soundVolume,
  onChangeSound,
  onChangeSoundVolume,
}: CompanionDrawerProps) {
  const [tab, setTab] = useState<CareTab>('focus')
  if (!open) return null

  const waterPct = Math.min(100, Math.round((hydration.todayMl / Math.max(1, hydration.goalMl)) * 100))

  return (
    <div className="overlay-backdrop drawer-mode" onClick={onClose}>
      <aside className="drawer-panel" onClick={(e) => e.stopPropagation()} aria-label="小窩陪伴工具">
        <div className="panel-header">
          <h2 className="panel-title">小窩陪伴</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="care-tabs">
          <button
            type="button"
            className={`care-tab-btn ${tab === 'focus' ? 'active' : ''}`}
            onClick={() => setTab('focus')}
          >
            <Timer size={14} /> 專注
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'water' ? 'active' : ''}`}
            onClick={() => setTab('water')}
          >
            <Droplets size={14} /> 喝水
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'weather' ? 'active' : ''}`}
            onClick={() => setTab('weather')}
          >
            <CloudSun size={14} /> 天氣
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'sleep' ? 'active' : ''}`}
            onClick={() => setTab('sleep')}
          >
            <Moon size={14} /> 白噪音
          </button>
        </div>

        <div className="panel-body">
          {tab === 'focus' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div className="pomo-time">{formatMMSS(pomoSecondsLeft)}</div>
                <div className="field-hint">
                  {pomoRunning ? '她正安靜趴在旁邊陪你專心' : `今天已一起專注 ${pomodoro.todaySessions} 次（${pomodoro.todayMinutes} 分）`}
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                  <button type="button" className="btn-primary" onClick={onStartPausePomo} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    {pomoRunning ? <Pause size={15} /> : <Play size={15} />}
                    {pomoRunning ? '暫停' : '開始陪讀'}
                  </button>
                  <button type="button" className="btn-secondary" onClick={onResetPomo} aria-label="重設時間">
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
                  {hydration.todayMl} <span style={{ fontSize: 14, color: 'var(--ink-muted)' }}>/ {hydration.goalMl} ml</span>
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

          {tab === 'sleep' && (
            <div className="care-section">
              <div className="field-group">
                <span className="field-label">睡前安靜背景音</span>
                <span className="field-hint">純本機即時合成，不耗網路流量。</span>
                <div className="model-list" style={{ marginTop: 4 }}>
                  {(
                    [
                      ['off', '關閉聲音', '安靜模式'],
                      ['rain', '🌧️ 窗邊細雨', '輕柔雨聲，適合發呆或入睡'],
                      ['ocean', '🌊 深夜微浪', '慢節奏海浪起伏'],
                      ['cozy', '🌙 暖燈低頻', '柔和深層白噪音'],
                    ] as const
                  ).map(([id, label, desc]) => (
                    <button
                      key={id}
                      type="button"
                      className={`model-card ${activeSound === id ? 'selected' : ''}`}
                      onClick={() => onChangeSound(id)}
                    >
                      <span className="model-card-title">{label}</span>
                      <span className="model-card-note">{desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {activeSound !== 'off' && (
                <div className="field-group">
                  <label className="field-label" htmlFor="sleep-vol">
                    音量（{Math.round(soundVolume * 100)}%）
                  </label>
                  <input
                    id="sleep-vol"
                    type="range"
                    min={0.05}
                    max={0.9}
                    step={0.05}
                    value={soundVolume}
                    onChange={(e) => onChangeSoundVolume(Number(e.target.value))}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
