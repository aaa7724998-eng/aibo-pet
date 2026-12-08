import { Settings } from 'lucide-react'
import { formatMMSS } from '../../services/companionCare'
import type { ActiveTrip, PetProfile, WeatherState } from '../../types/pet'
import type { CareTab } from '../CompanionDrawer'

interface TopHudProps {
  pet: PetProfile
  days: number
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
  days,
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
          </div>
          <div className="room-bond-mini-wrap" title={`相伴第 ${days} 天`}>
            <span className="room-id-sub">相伴第 {days} 天</span>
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
