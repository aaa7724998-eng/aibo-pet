import { memo, useEffect, useState } from 'react'
import { getBondProgressPct, getBondStage } from '../services/bondStages'
import { hapticLight, hapticMedium } from '../services/nativeBridge'
import { resolveWeatherAccessory } from '../services/weatherService'
import type { ActiveTrip, PetProfile, SnackId, WeatherState } from '../types/pet'
import { daysTogether } from '../utils/id'
import { CozyRoomBackdrop } from './CozyRoomBackdrop'
import type { CareTab } from './CompanionDrawer'
import { AwayTripCard } from './petstage/AwayTripCard'
import { ChatBar } from './petstage/ChatBar'
import { getAtmosphereKind } from './petstage/helpers'
import { ParticleLayer } from './petstage/ParticleLayer'
import { SideOrbs } from './petstage/SideOrbs'
import { TopHud } from './petstage/TopHud'
import { useLive2D } from './petstage/useLive2D'
import { useParticles } from './petstage/useParticles'

interface PetStageProps {
  isVisible: boolean
  pet: PetProfile
  live2dEnabled: boolean
  weather: WeatherState
  pomoRunning: boolean
  pomoSecondsLeft: number
  activeTrip: ActiveTrip | null
  tripSecondsLeft: number
  whisper: string
  lastChatSnippet?: string
  levelUpPulse: boolean
  hasApiKey: boolean
  onPetTap: () => void
  onGiveSnack: (snackId: SnackId) => void
  onOpenLife: (section?: CareTab) => void
  onOpenChat: () => void
  onOpenSettings: () => void
  onRecallTrip: () => void
}

export const PetStage = memo(function PetStage({
  isVisible,
  pet,
  live2dEnabled,
  weather,
  pomoRunning,
  pomoSecondsLeft,
  activeTrip,
  tripSecondsLeft,
  whisper,
  lastChatSnippet,
  levelUpPulse,
  hasApiKey,
  onPetTap,
  onGiveSnack,
  onOpenLife,
  onOpenChat,
  onOpenSettings,
  onRecallTrip,
}: PetStageProps) {
  const { hostRef, modelState } = useLive2D({
    isVisible,
    live2dEnabled,
    activeExpression: pet.activeExpression,
  })

  const [isPettingAnim, setIsPettingAnim] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const [snackTrayOpen, setSnackTrayOpen] = useState(false)
  const [currentHour, setCurrentHour] = useState(() => new Date().getHours())

  // Refresh hour once every 5 minutes so atmosphere stays accurate without impure render calls
  useEffect(() => {
    const id = window.setInterval(() => {
      setCurrentHour(new Date().getHours())
    }, 5 * 60_000)
    return () => window.clearInterval(id)
  }, [])

  const stage = getBondStage(pet.bond)
  const progressPct = getBondProgressPct(pet.bond)
  const days = daysTogether(pet.firstMetAt)
  const accessory = resolveWeatherAccessory(weather)
  const atmosKind = getAtmosphereKind(weather, currentHour)

  const { particles, spawnParticle, pickTapSymbol } = useParticles(hostRef, stage.level)

  const triggerBounce = () => {
    setIsPettingAnim(true)
    window.setTimeout(() => setIsPettingAnim(false), 320)
  }

  const handleTap = (e: React.MouseEvent<HTMLDivElement>) => {
    setSnackTrayOpen(false)
    void hapticLight()
    triggerBounce()
    spawnParticle('', 'ripple', e.clientX, e.clientY)
    spawnParticle(pickTapSymbol(), 'heart', e.clientX, e.clientY)
    onPetTap()
  }

  const handlePetButton = () => {
    void hapticLight()
    triggerBounce()
    spawnParticle(pickTapSymbol(), 'heart')
    onPetTap()
  }

  const handleSnack = (snackId: SnackId, emoji: string) => {
    void hapticMedium()
    triggerBounce()
    spawnParticle(emoji, 'snack')
    setSnackTrayOpen(false)
    onGiveSnack(snackId)
  }

  return (
    <section className={`home-room-view atmos-${atmosKind}`} aria-label="Aibo 的日系小窩">
      {/* Layered Illustrated Japanese Cozy Room Backdrop */}
      <CozyRoomBackdrop atmosphere={atmosKind} paused={!isVisible} />

      {/* Minimal Floating Top HUD */}
      <TopHud
        pet={pet}
        stage={stage}
        days={days}
        progressPct={progressPct}
        activeTrip={activeTrip}
        tripSecondsLeft={tripSecondsLeft}
        pomoRunning={pomoRunning}
        pomoSecondsLeft={pomoSecondsLeft}
        weather={weather}
        hasApiKey={hasApiKey}
        onOpenLife={onOpenLife}
        onOpenSettings={onOpenSettings}
      />

      {/* Main Full-Bleed Interactive Pet Canvas */}
      <div
        className="home-pet-stage"
        onClick={activeTrip ? undefined : handleTap}
        onPointerDown={() => {
          if (!activeTrip) setIsPressed(true)
        }}
        onPointerUp={() => setIsPressed(false)}
        onPointerLeave={() => setIsPressed(false)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (activeTrip) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            handlePetButton()
          }
        }}
        title={activeTrip ? `${pet.name} 正在外面散步` : '輕輕點一下摸摸她的頭'}
      >
        {levelUpPulse && <div className="levelup-halo" aria-hidden="true" />}

        {whisper && <div className="room-whisper-cloud">{whisper}</div>}

        {!activeTrip && accessory !== 'none' && (
          <div className="room-accessory-tag" aria-hidden="true">
            {accessory === 'umbrella' ? '☂️ 撐透明小傘' : '🕶️ 戴小墨鏡'}
          </div>
        )}

        <ParticleLayer particles={particles} />

        {!activeTrip && <div className="pet-ground-shadow" aria-hidden="true" />}

        <div
          ref={hostRef}
          className={`live2d-mount ${isPettingAnim ? 'petting' : ''} ${isPressed ? 'pressed' : ''}`}
          style={{
            display: activeTrip || !live2dEnabled || modelState === 'fallback' ? 'none' : 'flex',
          }}
        />

        {activeTrip ? (
          <AwayTripCard
            activeTrip={activeTrip}
            tripSecondsLeft={tripSecondsLeft}
            onRecallTrip={onRecallTrip}
          />
        ) : (
          (!live2dEnabled || modelState === 'fallback') && (
            <div
              className={`pet-fallback ${isPettingAnim ? 'petting' : ''} ${isPressed ? 'pressed' : ''}`}
            >
              <img src="./models/ug/icon.png" alt={pet.name} className="pet-fallback-img" />
              <span className="pet-tap-hint">輕點摸摸 {pet.name}</span>
            </div>
          )
        )}
      </div>

      {/* Minimal Floating Side Action Orbs (Thumb-Friendly Right Edge) */}
      <SideOrbs
        hasActiveTrip={Boolean(activeTrip)}
        snackTrayOpen={snackTrayOpen}
        onPet={handlePetButton}
        onToggleSnackTray={() => {
          void hapticLight()
          setSnackTrayOpen((v) => !v)
        }}
        onSnack={handleSnack}
        onOpenLife={onOpenLife}
      />

      {/* Floating Glass Quick-Chat Bar right above Bottom Dock */}
      <ChatBar petName={pet.name} lastChatSnippet={lastChatSnippet} onOpenChat={onOpenChat} />
    </section>
  )
})
