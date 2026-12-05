import { Compass, Heart, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SNACKS } from '../config/models'
import { getBondProgressPct, getBondStage } from '../services/bondStages'
import { formatMMSS } from '../services/companionCare'
import { hapticLight, hapticMedium } from '../services/nativeBridge'
import { subscribeLipSync } from '../services/ttsService'
import { resolveWeatherAccessory } from '../services/weatherService'
import type { ActiveTrip, ExpressionId, PetProfile, SnackId, WeatherState } from '../types/pet'
import { daysTogether } from '../utils/id'

interface PetStageProps {
  pet: PetProfile
  live2dEnabled: boolean
  weather: WeatherState
  pomoRunning: boolean
  pomoSecondsLeft: number
  activeTrip: ActiveTrip | null
  tripSecondsLeft: number
  whisper: string
  sheetSnap: 'peek' | 'half' | 'full'
  levelUpPulse: boolean
  onPetTap: () => void
  onGiveSnack: (snackId: SnackId) => void
  onOpenCompanion: () => void
  onOpenOuting: () => void
  onRecallTrip: () => void
  onExpandStage: () => void
}

interface FloatingParticle {
  id: number
  x: number
  y: number
  symbol: string
  kind: 'heart' | 'snack' | 'ripple'
}

interface PixiWindow {
  PIXI?: {
    Application: new (opts: Record<string, unknown>) => {
      view: HTMLCanvasElement
      stage: { addChild: (child: unknown) => void }
      renderer: { resize: (w: number, h: number) => void }
      destroy: (removeView?: boolean, stageOptions?: boolean) => void
    }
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

function getRoomAtmosphereClass(weather: WeatherState): string {
  const acc = resolveWeatherAccessory(weather)
  if (acc === 'umbrella') return 'atmos-rain'
  const hour = new Date().getHours()
  if (hour >= 5 && hour < 10) return 'atmos-morning'
  if (hour >= 10 && hour < 17) return 'atmos-day'
  if (hour >= 17 && hour < 21) return 'atmos-dusk'
  return 'atmos-night'
}

export function PetStage({
  pet,
  live2dEnabled,
  weather,
  pomoRunning,
  pomoSecondsLeft,
  activeTrip,
  tripSecondsLeft,
  whisper,
  sheetSnap,
  levelUpPulse,
  onPetTap,
  onGiveSnack,
  onOpenCompanion,
  onOpenOuting,
  onRecallTrip,
  onExpandStage,
}: PetStageProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const modelRef = useRef<Live2DInstance | null>(null)
  const gazeTargetRef = useRef({ x: 0, y: 0 })
  const gazeCurrentRef = useRef({ x: 0, y: 0 })
  const mouthOpenRef = useRef(0)
  const particleIdRef = useRef(0)

  const [modelState, setModelState] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [isPettingAnim, setIsPettingAnim] = useState(false)
  const [isPressed, setIsPressed] = useState(false)
  const [particles, setParticles] = useState<FloatingParticle[]>([])

  const stage = getBondStage(pet.bond)
  const progressPct = getBondProgressPct(pet.bond)
  const days = daysTogether(pet.firstMetAt)
  const accessory = resolveWeatherAccessory(weather)
  const atmosClass = getRoomAtmosphereClass(weather)

  useEffect(() => {
    return subscribeLipSync((mouthOpen) => {
      mouthOpenRef.current = mouthOpen
    })
  }, [])

  useEffect(() => {
    if (!live2dEnabled) return

    let cancelled = false
    let pixiApp: InstanceType<NonNullable<PixiWindow['PIXI']>['Application']> | null = null
    let rafId = 0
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
        const width = Math.max(180, Math.round(rect.width))
        const height = Math.max(160, Math.round(rect.height))

        pixiApp = new PIXI.Application({
          autoStart: true,
          backgroundAlpha: 0,
          antialias: true,
          resolution: Math.min(window.devicePixelRatio || 1, 2),
          autoDensity: true,
          width,
          height,
        })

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
          const scale = Math.min(r.width / baseW, r.height / baseH) * 1.15
          modelRef.current.scale.set(scale)
          modelRef.current.x = r.width / 2
          modelRef.current.y = r.height * 0.54
        }

        const scheduleFit = () => {
          if (fitRaf) window.cancelAnimationFrame(fitRaf)
          fitRaf = window.requestAnimationFrame(() => {
            fitRaf = 0
            fitModel()
          })
        }

        fitModel()
        resizeObserver = new ResizeObserver(scheduleFit)
        resizeObserver.observe(host)

        const tick = () => {
          if (cancelled) return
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
          rafId = window.requestAnimationFrame(tick)
        }
        rafId = window.requestAnimationFrame(tick)

        setModelState('ready')
      } catch {
        if (!cancelled) setModelState('fallback')
      }
    }

    void init()

    const handlePointerMove = (e: PointerEvent) => {
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1
      gazeTargetRef.current = {
        x: Math.max(-1, Math.min(1, nx)),
        y: Math.max(-1, Math.min(1, ny)),
      }
    }
    window.addEventListener('pointermove', handlePointerMove, { passive: true })

    return () => {
      cancelled = true
      window.removeEventListener('pointermove', handlePointerMove)
      if (rafId) window.cancelAnimationFrame(rafId)
      resizeObserver?.disconnect()
      modelRef.current = null
      try {
        pixiApp?.destroy(true, true)
      } catch {
        // ignore
      }
    }
  }, [live2dEnabled])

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
    let y = kind === 'snack' ? 76 : 44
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
    onGiveSnack(snackId)
  }

  return (
    <section
      className={`pet-stage-card ${atmosClass} snap-${sheetSnap}`}
      aria-label="寵物互動區"
    >
      {/* Dynamic Island compact pill shown on mobile when chat sheet is expanded to Full */}
      {sheetSnap === 'full' && (
        <button
          type="button"
          className="dynamic-pet-pill"
          onClick={onExpandStage}
          aria-label="展開寵物小房間"
        >
          <img src="./models/ug/icon.png" alt={pet.name} className="dynamic-pill-avatar" />
          <span className="dynamic-pill-text">
            {pomoRunning ? `🍅 專注中 ${formatMMSS(pomoSecondsLeft)}` : whisper || `${pet.name} · ${stage.title}`}
          </span>
          <span className="dynamic-pill-hint">點我看看她</span>
        </button>
      )}

      <div className="pet-stage-header">
        <span className="stage-tag">
          Lv.{stage.level} {stage.title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {activeTrip && (
            <button
              type="button"
              className="ambient-pill"
              onClick={onOpenOuting}
              title="查看她的外出進度"
            >
              🎒 {formatMMSS(tripSecondsLeft)}
            </button>
          )}
          {!activeTrip && pomoRunning && (
            <button
              type="button"
              className="ambient-pill"
              onClick={onOpenCompanion}
              title="正在一起專注"
            >
              🍅 {formatMMSS(pomoSecondsLeft)}
            </button>
          )}
          {!activeTrip && !pomoRunning && weather.current && (
            <button
              type="button"
              className="ambient-pill"
              onClick={onOpenCompanion}
              title="查看天氣與配件"
            >
              {weather.current.emoji} {Math.round(weather.current.temperatureC)}°
            </button>
          )}
          <span className="stage-days">第 {days} 天</span>
        </div>
      </div>

      <div
        className="pet-canvas-area"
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
            spawnParticle('✨', 'heart')
            onPetTap()
          }
        }}
        title={activeTrip ? `${pet.name} 正在外面散步` : '輕輕點一下摸摸她的頭'}
      >
        {levelUpPulse && <div className="levelup-halo" aria-hidden="true" />}

        {whisper && <div className="whisper-bubble">{whisper}</div>}

        {!activeTrip && accessory !== 'none' && (
          <div className="stage-accessory-badge" aria-hidden="true">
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
              // Outbound (0 -> 0.5 reaches destination), Return (0.5 -> 1 walks back home)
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
              <br />
              想我就直接傳訊息，我會在外面回你喔！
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

      <div className="pet-care-footer">
        <div className="bond-card">
          <div className="bond-row">
            <span className="bond-stage-name">{stage.subtitle}</span>
            <span className="bond-stage-sub">
              {stage.nextBond ? `熟度 ${Math.round(pet.bond)} / ${stage.nextBond}` : '已滿級羈絆'}
            </span>
          </div>
          <div
            className="bond-track"
            role="progressbar"
            aria-valuenow={progressPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="bond-fill" style={{ width: `${progressPct}%` }} />
          </div>
        </div>

        <div className="care-actions">
          <button
            type="button"
            className="care-btn"
            disabled={Boolean(activeTrip)}
            onClick={() => {
              void hapticLight()
              triggerBounce()
              spawnParticle(stage.level >= 3 ? '🧡' : '✨', 'heart')
              onPetTap()
            }}
          >
            <Heart size={14} /> 摸摸頭
          </button>
          {SNACKS.map((snack) => (
            <button
              key={snack.id}
              type="button"
              className="care-btn"
              disabled={Boolean(activeTrip)}
              onClick={() => handleSnack(snack.id, snack.emoji)}
            >
              <span>{snack.emoji}</span> {snack.label}
            </button>
          ))}
          <button
            type="button"
            className="care-btn care-btn-accent"
            onClick={() => {
              void hapticLight()
              onOpenOuting()
            }}
            title="拍外面給她看，或幫她裝小背包去散步"
          >
            <Compass size={14} /> 外面看看
          </button>
          <button
            type="button"
            className="care-btn"
            onClick={() => {
              void hapticLight()
              onOpenCompanion()
            }}
            title="睡眠、番茄鐘、喝水、天氣與五子棋"
          >
            <Sparkles size={14} /> 陪伴
          </button>
        </div>
      </div>
    </section>
  )
}
