import { Camera, Image as ImageIcon } from 'lucide-react'
import { memo, useRef } from 'react'
import { SNACKS } from '../../config/models'
import { getBondStage } from '../../services/bondStages'
import { formatMMSS } from '../../services/companionCare'
import { GPS_RADIUS_OPTIONS, getMaxGpsRadiusMeters } from '../../services/gpsRoamingService'
import { getUnlockedSpots, OUTING_SPOTS } from '../../services/outingService'
import type { ActiveTrip, ChatImage, SnackId } from '../../types/pet'
import { compressImageFile } from '../../utils/image'
import type { OutingForm } from './useCompanionForms'

export interface OutingPanelProps {
  form: OutingForm
  petName: string
  bond: number
  weatherCity: string | undefined
  activeTrip: ActiveTrip | null
  tripSecondsLeft: number
  visitedSpotCount: number
  souvenirCount: number
  isCreatingPostcard: boolean
  isStartingTrip: boolean
  nearbyScanInfo: string
  onCreatePhotoOuting: (image: ChatImage, placeLabel: string) => Promise<void>
  onStartSoloTrip: (opts: {
    snackId: SnackId
    durationMin: number
    useGps: boolean
    radiusMeters: number
  }) => Promise<void>
  onScanNearbyPois: (radiusMeters: number) => Promise<void>
  onRecallTrip: () => void
  onOpenAlbum: () => void
  onClose: () => void
}

export const OutingPanel = memo(function OutingPanel({
  form,
  petName,
  bond,
  weatherCity,
  activeTrip,
  tripSecondsLeft,
  visitedSpotCount,
  souvenirCount,
  isCreatingPostcard,
  isStartingTrip,
  nearbyScanInfo,
  onCreatePhotoOuting,
  onStartSoloTrip,
  onScanNearbyPois,
  onRecallTrip,
  onOpenAlbum,
  onClose,
}: OutingPanelProps) {
  const {
    placeInput,
    setPlaceInput,
    selectedSnack,
    setSelectedSnack,
    selectedDuration,
    setSelectedDuration,
    tripMode,
    setTripMode,
    selectedRadius,
    setSelectedRadius,
  } = form
  const cameraRef = useRef<HTMLInputElement>(null)
  const albumRef = useRef<HTMLInputElement>(null)

  const unlockedSpots = getUnlockedSpots(bond)
  const currentStageLevel = getBondStage(bond).level
  const maxRadius = getMaxGpsRadiusMeters(bond)
  const effectiveRadius = Math.min(selectedRadius, maxRadius)

  const handlePickedPhoto = async (file: File | null) => {
    if (!file) return
    try {
      const compressed = await compressImageFile(file)
      if (!compressed) return
      const label = placeInput.trim() || weatherCity || '外面某個角落'
      await onCreatePhotoOuting(compressed, label)
      setPlaceInput('')
    } finally {
      if (cameraRef.current) cameraRef.current.value = ''
      if (albumRef.current) albumRef.current.value = ''
    }
  }

  return (
    <div className="care-section">
      <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
        <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
          📷 帶 {petName} 看真實的外面
        </div>
        <div className="field-hint">
          拍下眼前的天空、街道、咖啡廳或海邊，她會仔細看照片並合成一張屬於你們的拍立得合照！
        </div>

        <div className="field-group" style={{ marginTop: 10 }}>
          <input
            className="text-input"
            value={placeInput}
            onChange={(e) => setPlaceInput(e.target.value)}
            placeholder={
              weatherCity
                ? `地點小標籤（留白預設：${weatherCity}）`
                : '地點小標籤，例如：淡水河邊、家附近公園'
            }
            maxLength={24}
          />
        </div>

        <input
          ref={cameraRef}
          type="file"
          accept="image/*"
          capture="environment"
          style={{ display: 'none' }}
          onChange={(e) => void handlePickedPhoto(e.target.files?.[0] ?? null)}
        />
        <input
          ref={albumRef}
          type="file"
          accept="image/*"
          style={{ display: 'none' }}
          onChange={(e) => void handlePickedPhoto(e.target.files?.[0] ?? null)}
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            disabled={isCreatingPostcard}
            onClick={() => cameraRef.current?.click()}
          >
            <Camera size={15} />
            {isCreatingPostcard ? '正在沖洗拍立得…' : '現場拍一張'}
          </button>
          <button
            type="button"
            className="btn-secondary"
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            disabled={isCreatingPostcard}
            onClick={() => albumRef.current?.click()}
          >
            <ImageIcon size={14} /> 選相簿
          </button>
        </div>
      </div>

      <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 15, fontWeight: 700 }}>🎒 幫她裝小背包自己去散步</span>
          <span className="field-hint">
            已解鎖 {unlockedSpots.length}/{OUTING_SPOTS.length} 處
          </span>
        </div>
        <div className="field-hint" style={{ marginTop: 4 }}>
          熟度越高她敢走得越遠（家門口 → 城市 → 海邊山間 → 夢幻遠方），回家會帶回風景明信片與路邊小紀念品。
        </div>

        {activeTrip ? (
          <div className="quota-card" style={{ marginTop: 12 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>
              🐾 正在「{activeTrip.spotName}」散步中
            </div>
            <div className="field-hint" style={{ marginTop: 4 }}>
              預計還有 {formatMMSS(tripSecondsLeft)} 回家；期間一樣可以照常聊天喔！
            </div>
            <button
              type="button"
              className="btn-secondary"
              style={{ marginTop: 10, fontSize: 12.5 }}
              onClick={onRecallTrip}
            >
              🏡 提早叫她回家
            </button>
          </div>
        ) : (
          <>
            <div className="field-group" style={{ marginTop: 10 }}>
              <span className="field-label">散步探索方式</span>
              <div className="seg-tabs">
                <button
                  type="button"
                  className={`seg-tab ${tripMode === 'gps' ? 'active' : ''}`}
                  onClick={() => setTripMode('gps')}
                >
                  📍 附近真實地點 (GPS)
                </button>
                <button
                  type="button"
                  className={`seg-tab ${tripMode === 'classic' ? 'active' : ''}`}
                  onClick={() => setTripMode('classic')}
                >
                  ✨ 經典想像地圖
                </button>
              </div>
            </div>

            {tripMode === 'gps' && (
              <div className="field-group" style={{ marginTop: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span className="field-label">GPS 探索半徑（隨熟度擴大）</span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 11.5, padding: '3px 8px' }}
                    disabled={isStartingTrip}
                    onClick={() => void onScanNearbyPois(effectiveRadius)}
                  >
                    🔍 掃描附近
                  </button>
                </div>
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                  {GPS_RADIUS_OPTIONS.map((opt) => {
                    const locked = opt.minLevel > currentStageLevel
                    return (
                      <button
                        key={opt.meters}
                        type="button"
                        disabled={locked}
                        className={`chip-opt ${!locked && effectiveRadius === opt.meters ? 'selected' : ''} ${locked ? 'gps-radius-locked' : ''}`}
                        onClick={() => setSelectedRadius(opt.meters)}
                        title={locked ? `熟度 Lv.${opt.minLevel} 解鎖` : `探索周圍 ${opt.label}`}
                      >
                        <div>{opt.label}</div>
                        {locked && <div style={{ fontSize: 10, opacity: 0.72 }}>Lv.{opt.minLevel}</div>}
                      </button>
                    )
                  })}
                </div>
                {nearbyScanInfo && (
                  <div className="field-hint" style={{ marginTop: 4 }}>
                    {nearbyScanInfo}
                  </div>
                )}
              </div>
            )}

            <div className="field-group" style={{ marginTop: 8 }}>
              <span className="field-label">塞進背包的點心</span>
              <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {SNACKS.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`chip-opt ${selectedSnack === s.id ? 'selected' : ''}`}
                    onClick={() => setSelectedSnack(s.id)}
                  >
                    {s.emoji} {s.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="field-group" style={{ marginTop: 8 }}>
              <span className="field-label">這次想讓她去多久</span>
              <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                {[
                  { min: 5, label: '5 分小繞' },
                  { min: 20, label: '20 分附近' },
                  { min: 60, label: '60 分遠足' },
                ].map((opt) => (
                  <button
                    key={opt.min}
                    type="button"
                    className={`chip-opt ${selectedDuration === opt.min ? 'selected' : ''}`}
                    onClick={() => setSelectedDuration(opt.min)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="button"
              className="btn-primary"
              style={{ marginTop: 12, width: '100%' }}
              disabled={isStartingTrip}
              onClick={() => {
                void onStartSoloTrip({
                  snackId: selectedSnack,
                  durationMin: selectedDuration,
                  useGps: tripMode === 'gps',
                  radiusMeters: effectiveRadius,
                }).then(() => onClose())
              }}
            >
              {isStartingTrip
                ? '📡 正在偵測附近好玩的地方…'
                : tripMode === 'gps'
                  ? `📍 讓 ${petName} 去周圍 ${GPS_RADIUS_OPTIONS.find((o) => o.meters === effectiveRadius)?.label ?? '附近'} 探險`
                  : `🎒 讓 ${petName} 背小背包出發`}
            </button>
          </>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px solid var(--border)',
          }}
        >
          <span className="field-hint">
            已去過 {visitedSpotCount} 處 · 紀念品 {souvenirCount}/{OUTING_SPOTS.length}
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={{ fontSize: 12, padding: '5px 10px' }}
            onClick={() => {
              onClose()
              onOpenAlbum()
            }}
          >
            🖼️ 看明信片相簿
          </button>
        </div>
      </div>
    </div>
  )
})
