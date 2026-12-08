import { useState } from 'react'
import { Navigation } from 'lucide-react'
import type { TurnToolChip, TurnToolNavAction } from '../../types/pet'
import { hapticLight } from '../../services/nativeBridge'
import { launchNavigation } from '../../services/navigationService'

interface WhisperChipRowProps {
  turnId: string
  chips: TurnToolChip[]
  onUndoToolChip?: (turnId: string, chipId: string) => void
  onShowToast?: (message: string) => void
}

export function WhisperChipRow({
  turnId,
  chips,
  onUndoToolChip,
  onShowToast,
}: WhisperChipRowProps) {
  const [expandedChipId, setExpandedChipId] = useState<string | null>(null)

  const handleOpenNav = async (nav: TurnToolNavAction) => {
    void hapticLight()
    const res = await launchNavigation(nav, { startCopilotOverlay: true })
    if (res.launched) {
      const targetName = nav.label || nav.destination
      onShowToast?.(
        res.copilotStarted
          ? `🧭 已開啟 Google Maps 導航「${targetName}」，Aibo 副駕懸浮中`
          : `🧭 已開啟 Google Maps 導航「${targetName}」`
      )
    } else {
      onShowToast?.('無法開啟地圖導航，請確認裝置已安裝 Google Maps 或瀏覽器')
    }
  }

  return (
    <div className="whisper-chip-row" aria-label="順手完成的小動作">
      {chips.map((chip) => {
        const expanded = expandedChipId === chip.id && Boolean(chip.detail)
        const hasNav = Boolean(chip.navAction && !chip.undone)
        return (
          <div key={chip.id} className="whisper-chip-wrap">
            <span
              className={`whisper-chip ${chip.undone ? 'undone' : ''} ${hasNav ? 'nav-chip' : ''}`}
            >
              <button
                type="button"
                className="whisper-chip-main"
                onClick={() => {
                  if (chip.detail) {
                    setExpandedChipId((cur) => (cur === chip.id ? null : chip.id))
                  } else if (chip.navAction && !chip.undone) {
                    void handleOpenNav(chip.navAction)
                  }
                }}
                aria-expanded={chip.detail ? expanded : undefined}
              >
                <span>{chip.icon}</span>
                <span>{chip.undone ? `已撤銷 · ${chip.label}` : chip.label}</span>
              </button>

              {hasNav && chip.navAction && (
                <button
                  type="button"
                  className="whisper-chip-nav"
                  onClick={() => void handleOpenNav(chip.navAction!)}
                  aria-label={`用 Google Maps 導航去 ${chip.navAction.label || chip.navAction.destination}`}
                >
                  <Navigation size={11} />
                  <span>導航</span>
                </button>
              )}

              {!chip.undone && chip.undoAction && onUndoToolChip && (
                <button
                  type="button"
                  className="whisper-chip-undo"
                  onClick={() => {
                    void hapticLight()
                    onUndoToolChip(turnId, chip.id)
                  }}
                  aria-label={`撤銷 ${chip.label}`}
                >
                  撤銷
                </button>
              )}
            </span>

            {expanded && chip.detail && (
              <div className="whisper-chip-detail">{chip.detail}</div>
            )}
          </div>
        )
      })}
    </div>
  )
}
