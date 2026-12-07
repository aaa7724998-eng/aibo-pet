import { formatMMSS } from '../../services/companionCare'
import type { ActiveTrip } from '../../types/pet'

interface AwayTripCardProps {
  activeTrip: ActiveTrip
  tripSecondsLeft: number
  onRecallTrip: () => void
}

export function AwayTripCard({ activeTrip, tripSecondsLeft, onRecallTrip }: AwayTripCardProps) {
  return (
    <div className="away-trip-card" onClick={(e) => e.stopPropagation()}>
      <div className="away-trip-emoji">{activeTrip.isRealGps ? '🧭' : '🎒'}</div>
      <div className="away-trip-title">我背小背包去「{activeTrip.spotName}」看看囉</div>
      {activeTrip.isRealGps &&
        (() => {
          const totalSec = Math.max(1, Math.round((activeTrip.returnAt - activeTrip.startedAt) / 1000))
          const elapsedPct = Math.min(1, Math.max(0, 1 - tripSecondsLeft / totalSec))
          const trackPct = elapsedPct <= 0.5 ? elapsedPct * 200 : (1 - elapsedPct) * 200
          const phaseLabel =
            elapsedPct < 0.35
              ? '正在往目的地走去…'
              : elapsedPct < 0.72
                ? '抵達晃晃中 ✨'
                : '正在慢慢走回家…'
          return (
            <div className="roaming-radar-box">
              <div className="roaming-radar-meta">
                <span>📍 {activeTrip.regionLabel}</span>
                <span>{phaseLabel}</span>
              </div>
              <div className="roaming-radar-track" aria-hidden="true">
                <span className="roaming-radar-node">🏠</span>
                <div className="roaming-radar-line">
                  <span
                    className="roaming-radar-paw"
                    style={{ left: `${Math.min(94, Math.max(6, trackPct))}%` }}
                  >
                    🐾
                  </span>
                </div>
                <span className="roaming-radar-node">📍</span>
              </div>
            </div>
          )
        })()}
      <div className="away-trip-sub">
        預計還有 <strong>{formatMMSS(tripSecondsLeft)}</strong> 回家，帶點東西給你～
      </div>
      <button
        type="button"
        className="btn-secondary"
        style={{ marginTop: 10, fontSize: 12.5, padding: '6px 14px' }}
        onClick={onRecallTrip}
      >
        🏡 叫她提早回家
      </button>
    </div>
  )
}
