import { Settings } from 'lucide-react'
import type { BondStageSpec } from '../../services/bondStages'
import { formatMMSS } from '../../services/companionCare'
import type { ActiveTrip, PetProfile, WeatherState } from '../../types/pet'
import type { CareTab } from '../CompanionDrawer'

interface TopHudProps {
  pet: PetProfile
  stage: BondStageSpec
  days: number
  progressPct: number
  activeTrip: ActiveTrip | null
  tripSecondsLeft: number
  pomoRunning: boolean
  pomoSecondsLeft: number
  weather: WeatherState
  hasApiKey: boolean
  onOpenLife: (section?: CareTab) => void
  onOpenSettings: () => void
}

export function TopHud({
  pet,
  stage,
  days,
  progressPct,
  activeTrip,
  tripSecondsLeft,
  pomoRunning,
  pomoSecondsLeft,
  weather,
  hasApiKey,
  onOpenLife,
  onOpenSettings,
}: TopHudProps) {
  return (
    <header className="room-floating-hud">
      <div className="room-identity-pill">
        <img src="./models/ug/icon.png" alt={pet.name} className="room-id-avatar" />
        <div className="room-id-meta">
          <div className="room-id-top">
            <span className="room-id-name">{pet.name}</span>
            <span className="room-id-lvl">Lv.{stage.level}</span>
          </div>
          <div className="room-bond-mini-wrap" title={`熟度 ${Math.round(pet.bond)} · 第 ${days} 天`}>
            <span className="room-id-sub">
              {stage.title} · 第 {days} 天
            </span>
            <div className="room-bond-mini-track">
              <div className="room-bond-mini-fill" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      <div className="room-hud-right">
        {activeTrip ? (
          <button
            type="button"
            className="room-status-pill live"
            onClick={() => onOpenLife('outing')}
          >
            🎒 {formatMMSS(tripSecondsLeft)}
          </button>
        ) : pomoRunning ? (
          <button
            type="button"
            className="room-status-pill live"
            onClick={() => onOpenLife('focus')}
          >
            🍅 {formatMMSS(pomoSecondsLeft)}
          </button>
        ) : weather.current ? (
          <button type="button" className="room-status-pill" onClick={() => onOpenLife('weather')}>
            {weather.current.emoji} {Math.round(weather.current.temperatureC)}°
          </button>
        ) : null}

        <button
          type="button"
          className={`room-icon-orb ${!hasApiKey ? 'attention' : ''}`}
          onClick={onOpenSettings}
          aria-label="開啟設定"
          title={hasApiKey ? '設定' : '填入 Gemini API Key'}
        >
          <Settings size={17} />
        </button>
      </div>
    </header>
  )
}
