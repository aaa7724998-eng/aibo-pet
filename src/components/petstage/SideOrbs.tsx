import { Compass, Cookie, Heart } from 'lucide-react'
import { SNACKS } from '../../config/models'
import { hapticLight } from '../../services/nativeBridge'
import type { SnackId } from '../../types/pet'
import type { CareTab } from '../CompanionDrawer'

interface SideOrbsProps {
  hasActiveTrip: boolean
  snackTrayOpen: boolean
  onPet: () => void
  onToggleSnackTray: () => void
  onSnack: (snackId: SnackId, emoji: string) => void
  onOpenLife: (section?: CareTab) => void
}

/** Thumb-friendly right-edge action orbs (pet / snack tray / outing). */
export function SideOrbs({
  hasActiveTrip,
  snackTrayOpen,
  onPet,
  onToggleSnackTray,
  onSnack,
  onOpenLife,
}: SideOrbsProps) {
  return (
    <div className="room-side-orbs" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className="room-action-orb"
        disabled={hasActiveTrip}
        onClick={onPet}
        title="摸摸頭"
        aria-label="摸摸頭"
      >
        <Heart size={19} />
        <span>摸頭</span>
      </button>

      <div className="room-snack-cluster">
        {snackTrayOpen && !hasActiveTrip && (
          <div className="room-snack-popout" role="menu" aria-label="選擇點心">
            {SNACKS.map((s) => (
              <button
                key={s.id}
                type="button"
                className="room-snack-pill"
                onClick={() => onSnack(s.id, s.emoji)}
              >
                <span>{s.emoji}</span>
                <span>{s.label}</span>
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className={`room-action-orb ${snackTrayOpen ? 'active' : ''}`}
          disabled={hasActiveTrip}
          onClick={onToggleSnackTray}
          title="餵點心"
          aria-label="展開點心托盤"
        >
          <Cookie size={19} />
          <span>點心</span>
        </button>
      </div>

      <button
        type="button"
        className="room-action-orb accent"
        onClick={() => {
          void hapticLight()
          onOpenLife('outing')
        }}
        title="帶她去外面看看"
        aria-label="去外面看看"
      >
        <Compass size={19} />
        <span>出門</span>
      </button>
    </div>
  )
}
