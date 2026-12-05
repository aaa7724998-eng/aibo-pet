import { Compass, Cookie, Heart, MessageCircle, Settings, Sparkles } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { SNACKS } from '../config/models'
import { getBondProgressPct, getBondStage } from '../services/bondStages'
import { formatMMSS } from '../services/companionCare'
import { hapticLight, hapticMedium } from '../services/nativeBridge'
import { subscribeLipSync } from '../services/ttsService'
import { resolveWeatherAccessory } from '../services/weatherService'
import type { ActiveTrip, ExpressionId, PetProfile, SnackId, WeatherState } from '../types/pet'
import { daysTogether } from '../utils/id'
import { CozyRoomBackdrop } from './CozyRoomBackdrop'
import type { CareTab } from './CompanionDrawer'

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

interface FloatingParticle {
  id: number
  x: number
  y: number
  symbol: string
  kind: 'heart' | 'snack' | 'ripple'
}

interface PixiAppInstance {
  view: HTMLCanvasElement
  stage: { addChild: (child: unknown) => void }
  renderer: { resize: (w: number, h: number) => void }
  ticker?: { start: () => void; stop: () => void }
  start?: () => void
  stop?: () => void
  destroy: (removeView?: boolean, stageOptions?: boolean) => void
}

interface PixiWindow {
  PIXI?: {
    Application: new (opts: Record<string, unknown>) => PixiAppInstance
    live2d?: {
      Live2DModel: {
        from: (
          url: string,
          opts?: Record<string, unknown>
        ) => Promise<{
          anchor: { set: (x: number, y: number) => void }
          scale: { set: (s: number) => void }
          x: number
          y: number
          width: number
          height: number
          expression: (name?: string) => void
          internalModel?: {
            originalWidth?: number
            originalHeight?: number
            coreModel?: {
              setParameterValueById: (id: string, val: number) => void
            }
          }
          destroy: () => void
        }>
      }
    }
  }
}

type Live2DInstance = Awaited<
  ReturnType<NonNullable<NonNullable<PixiWindow['PIXI']>['live2d']>['Live2DModel']['from']>
>

function getAtmosphereKind(
  weather: WeatherState,
  hour: number
): 'morning' | 'day' | 'dusk' | 'rain' | 'night' {
  const acc = resolveWeatherAccessory(weather)
  if (acc === 'umbrella') return 'rain'
  if (hour >= 5 && hour < 10) return 'morning'
  if (hour >= 10 && hour < 17) return 'day'
  if (hour >= 17 && hour < 21) return 'dusk'
  return 'night'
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
  const hostRef = useRef<HTMLDivElement>(null)
  const pixiAppRef = useRef<PixiAppInstance | null>(null)
  const modelRef = useRef<Live2DInstance | null>(null)
  const fitModelRef = useRef<(() => void) | null>(null)
  const gazeRafRef = useRef<number>(0)
  const visibleRef = useRef(isVisible)
  const gazeTargetRef = useRef({ x: 0, y: 0 })
  const gazeCurrentRef = useRef({ x: 0, y: 0 })
  const mouthOpenRef = useRef(0)
  const particleIdRef = useRef(0)

  const [modelState, setModelState] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [isPettingAnim, setIsPettingAnim] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const [snackTrayOpen, setSnackTrayOpen] = useState(false)
  const [particles, setParticles] = useState<FloatingParticle[]>([])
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

  useEffect(() => {
    return subscribeLipSync((mouthOpen) => {
      mouthOpenRef.current = mouthOpen
    })
  }, [])

  // Initialize PixiJS + Live2D ONCE and keep alive across tab switches
  useEffect(() => {
    if (!live2dEnabled) return

    let cancelled = false
    let pixiApp: PixiAppInstance | null = null
    let resizeObserver: ResizeObserver | null = null

    const waitRuntime = async () => {
      for (let i = 0; i < 35; i++) {
        const pixi = (window as unknown as PixiWindow).PIXI
        if (pixi?.live2d?.Live2DModel) return pixi
        await new Promise((r) => setTimeout(r, 120))
        if (cancelled) return null
      }
      return null
    }

    const init = async () => {
      const host = hostRef.current
      if (!host) return
      const PIXI = await waitRuntime()
      if (!PIXI?.live2d || cancelled) {
        if (!cancelled) setModelState('fallback')
        return
      }

      try {
        const rect = host.getBoundingClientRect()
        const width = Math.max(220, Math.round(rect.width))
        const height = Math.max(220, Math.round(rect.height))

        pixiApp = new PIXI.Application({
          autoStart: visibleRef.current && !document.hidden,
          backgroundAlpha: 0,
          antialias: true,
          powerPreference: 'high-performance',
          // Cap resolution at 1.5x to cut ~44% WebGL fill-rate on 3x DPR mobile GPUs
          resolution: Math.min(window.devicePixelRatio || 1, 1.5),
          autoDensity: true,
          width,
          height,
        })

        pixiAppRef.current = pixiApp
        host.innerHTML = ''
        host.appendChild(pixiApp.view)

        const model = await PIXI.live2d.Live2DModel.from('./models/ug/ugofficial.model3.json', {
          autoInteract: false,
        })

        if (cancelled) {
          model.destroy()
          return
        }

        modelRef.current = model
        model.anchor.set(0.5, 0.5)
        pixiApp.stage.addChild(model)

        const baseW = model.internalModel?.originalWidth || model.width || 2048
        const baseH = model.internalModel?.originalHeight || model.height || 2048

        let fitRaf = 0
        const fitModel = () => {
          if (!hostRef.current || !pixiApp || !modelRef.current) return
          const r = hostRef.current.getBoundingClientRect()
          if (r.width < 20 || r.height < 20) return
          pixiApp.renderer.resize(r.width, r.height)
          const scale = Math.min(r.width / baseW, r.height / baseH) * 1.12
          modelRef.current.scale.set(scale)
          modelRef.current.x = r.width / 2
          modelRef.current.y = r.height * 0.57
        }
        fitModelRef.current = fitModel

        const scheduleFit = () => {
          if (!visibleRef.current) return
          if (fitRaf) window.cancelAnimationFrame(fitRaf)
          fitRaf = window.requestAnimationFrame(() => {
            fitRaf = 0
            fitModel()
          })
        }

        fitModel()
        resizeObserver = new ResizeObserver(scheduleFit)
        resizeObserver.observe(host)

        if (!visibleRef.current || document.hidden) {
          pixiApp.stop?.()
          pixiApp.ticker?.stop()
        }

        setModelState('ready')
      } catch {
        if (!cancelled) setModelState('fallback')
      }
    }

    void init()

    return () => {
      cancelled = true
      if (gazeRafRef.current) {
        window.cancelAnimationFrame(gazeRafRef.current)
        gazeRafRef.current = 0
      }
      resizeObserver?.disconnect()
      fitModelRef.current = null
      modelRef.current = null
      pixiAppRef.current = null
      try {
        pixiApp?.destroy(true, true)
      } catch {
        // ignore
      }
    }
  }, [live2dEnabled])

  // Pause/Resume PixiJS ticker, gaze RAF, and pointermove listener based on tab & app visibility
  useEffect(() => {
    visibleRef.current = isVisible
    if (!live2dEnabled) return

    const stopLoops = () => {
      if (gazeRafRef.current) {
        window.cancelAnimationFrame(gazeRafRef.current)
        gazeRafRef.current = 0
      }
      pixiAppRef.current?.stop?.()
      pixiAppRef.current?.ticker?.stop()
    }

    const runGazeTick = () => {
      if (!visibleRef.current || document.hidden) {
        gazeRafRef.current = 0
        return
      }
      const cur = gazeCurrentRef.current
      const tgt = gazeTargetRef.current
      cur.x += (tgt.x - cur.x) * 0.08
      cur.y += (tgt.y - cur.y) * 0.08
      const core = modelRef.current?.internalModel?.coreModel
      if (core) {
        core.setParameterValueById('ParamAngleX', cur.x * 22)
        core.setParameterValueById('ParamAngleY', -cur.y * 16)
        core.setParameterValueById('ParamEyeBallX', cur.x * 0.75)
        core.setParameterValueById('ParamEyeBallY', -cur.y * 0.65)
        if (mouthOpenRef.current > 0.01) {
          core.setParameterValueById('ParamMouthOpenY', mouthOpenRef.current)
        }
      }
      gazeRafRef.current = window.requestAnimationFrame(runGazeTick)
    }

    const startLoops = () => {
      if (!visibleRef.current || document.hidden) return
      pixiAppRef.current?.start?.()
      pixiAppRef.current?.ticker?.start()
      fitModelRef.current?.()
      if (!gazeRafRef.current) {
        gazeRafRef.current = window.requestAnimationFrame(runGazeTick)
      }
    }

    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      gazeTargetRef.current = {
        x: Math.max(-1, Math.min(1, nx)),
        y: Math.max(-1, Math.min(1, ny)),
      }
    }

    const handleDocVis = () => {
      if (document.hidden || !visibleRef.current) stopLoops()
      else startLoops()
    }

    if (isVisible) {
      startLoops()
      window.addEventListener('pointermove', handlePointerMove, { passive: true })
      document.addEventListener('visibilitychange', handleDocVis)
    } else {
      stopLoops()
    }

    return () => {
      window.removeEventListener('pointermove', handlePointerMove)
      document.removeEventListener('visibilitychange', handleDocVis)
      if (gazeRafRef.current) {
        window.cancelAnimationFrame(gazeRafRef.current)
        gazeRafRef.current = 0
      }
    }
  }, [isVisible, live2dEnabled, modelState])

  useEffect(() => {
    const model = modelRef.current
    if (!model) return
    try {
      const expr: ExpressionId = pet.activeExpression
      if (expr === 'default') model.expression('')
      else model.expression(expr)
    } catch {
      // ignore
    }
  }, [pet.activeExpression, modelState])

  const spawnParticle = (
    symbol: string,
    kind: FloatingParticle['kind'],
    clientX?: number,
    clientY?: number
  ) => {
    const area = hostRef.current?.parentElement
    const jitterX = kind === 'heart' ? (Math.random() - 0.5) * 14 : 0
    let x = 50 + jitterX
    let y = kind === 'snack' ? 74 : 45
    if (area && clientX !== undefined && clientY !== undefined) {
      const rect = area.getBoundingClientRect()
      x = Math.max(
        16,
        Math.min(84, ((clientX - rect.left) / Math.max(1, rect.width)) * 100 + jitterX * 0.45)
      )
      y = Math.max(18, Math.min(76, ((clientY - rect.top) / Math.max(1, rect.height)) * 100))
    }
    const id = ++particleIdRef.current
    setParticles((prev) => [...prev.slice(-7), { id, x, y, symbol, kind }])
    window.setTimeout(() => {
      setParticles((prev) => prev.filter((p) => p.id !== id))
    }, 960)
  }

  const triggerBounce = () => {
    setIsPettingAnim(true)
    window.setTimeout(() => setIsPettingAnim(false), 320)
  }

  const pickTapSymbol = () => {
    const pool = stage.level >= 3 ? ['🧡', '✨', '🤍', '🐾'] : ['✨', '🤍', '🐾']
    return pool[particleIdRef.current % pool.length]
  }

  const handleTap = (e: React.MouseEvent<HTMLDivElement>) => {
    setSnackTrayOpen(false)
    void hapticLight()
    triggerBounce()
    spawnParticle('', 'ripple', e.clientX, e.clientY)
    spawnParticle(pickTapSymbol(), 'heart', e.clientX, e.clientY)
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
      <header className="room-floating-hud">
        <div className="room-identity-pill">
          <img src="./models/ug/icon.png" alt={pet.name} className="room-id-avatar" />
          <div className="room-id-meta">
            <div className="room-id-top">
              <span className="room-id-name">{pet.name}</span>
              <span className="room-id-lvl">Lv.{stage.level}</span>
            </div>
            <div className="room-bond-mini-wrap" title={`熟度 ${Math.round(pet.bond)} · 第 ${days} 天`}>
              <span className="room-id-sub">{stage.title} · 第 {days} 天</span>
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
            <button
              type="button"
              className="room-status-pill"
              onClick={() => onOpenLife('weather')}
            >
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
            void hapticLight()
            triggerBounce()
            spawnParticle(pickTapSymbol(), 'heart')
            onPetTap()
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

        {particles.map((p) =>
          p.kind === 'ripple' ? (
            <span
              key={p.id}
              className="tap-ripple"
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              aria-hidden="true"
            />
          ) : (
            <span
              key={p.id}
              className={p.kind === 'snack' ? 'fly-snack' : 'float-heart'}
              style={{ left: `${p.x}%`, top: `${p.y}%` }}
              aria-hidden="true"
            >
              {p.symbol}
            </span>
          )
        )}

        {!activeTrip && <div className="pet-ground-shadow" aria-hidden="true" />}

        <div
          ref={hostRef}
          className={`live2d-mount ${isPettingAnim ? 'petting' : ''} ${isPressed ? 'pressed' : ''}`}
          style={{
            display: activeTrip || !live2dEnabled || modelState === 'fallback' ? 'none' : 'flex',
          }}
        />

        {activeTrip ? (
          <div className="away-trip-card" onClick={(e) => e.stopPropagation()}>
            <div className="away-trip-emoji">{activeTrip.isRealGps ? '🧭' : '🎒'}</div>
            <div className="away-trip-title">
              我背小背包去「{activeTrip.spotName}」看看囉
            </div>
            {activeTrip.isRealGps && (() => {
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
      <div className="room-side-orbs" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="room-action-orb"
          disabled={Boolean(activeTrip)}
          onClick={() => {
            void hapticLight()
            triggerBounce()
            spawnParticle(pickTapSymbol(), 'heart')
            onPetTap()
          }}
          title="摸摸頭"
          aria-label="摸摸頭"
        >
          <Heart size={19} />
          <span>摸頭</span>
        </button>

        <div className="room-snack-cluster">
          {snackTrayOpen && !activeTrip && (
            <div className="room-snack-popout" role="menu" aria-label="選擇點心">
              {SNACKS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  className="room-snack-pill"
                  onClick={() => handleSnack(s.id, s.emoji)}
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
            disabled={Boolean(activeTrip)}
            onClick={() => {
              void hapticLight()
              setSnackTrayOpen((v) => !v)
            }}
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

      {/* Floating Glass Quick-Chat Bar right above Bottom Dock */}
      <div className="room-bottom-chat-bar">
        <button
          type="button"
          className="room-chat-launcher"
          onClick={() => {
            void hapticLight()
            onOpenChat()
          }}
        >
          <span className="room-chat-launcher-icon">
            <MessageCircle size={17} />
          </span>
          <span className="room-chat-launcher-text">
            {lastChatSnippet
              ? `「${lastChatSnippet.slice(0, 26)}${lastChatSnippet.length > 26 ? '…' : ''}」`
              : `跟 ${pet.name} 聊兩句…`}
          </span>
          <span className="room-chat-launcher-cta">
            <Sparkles size={13} /> 聊天
          </span>
        </button>
      </div>
    </section>
  )
})
