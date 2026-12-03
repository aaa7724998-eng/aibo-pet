import { ChevronDown, ChevronUp, Heart, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SNACKS } from '../config/models'
import { getBondProgressPct, getBondStage } from '../services/bondStages'
import { formatMMSS } from '../services/companionCare'
import { subscribeLipSync } from '../services/ttsService'
import { resolveWeatherAccessory } from '../services/weatherService'
import type { ExpressionId, PetProfile, SnackId, WeatherState } from '../types/pet'
import { daysTogether } from '../utils/id'

interface PetStageProps {
  pet: PetProfile
  live2dEnabled: boolean
  weather: WeatherState
  pomoRunning: boolean
  pomoSecondsLeft: number
  whisper: string
  compactMobile: boolean
  onToggleCompactMobile: () => void
  onPetTap: () => void
  onGiveSnack: (snackId: SnackId) => void
  onOpenCompanion: () => void
}

interface FloatingParticle {
  id: number
  x: number
  y: number
  symbol: string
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

export function PetStage({
  pet,
  live2dEnabled,
  weather,
  pomoRunning,
  pomoSecondsLeft,
  whisper,
  compactMobile,
  onToggleCompactMobile,
  onPetTap,
  onGiveSnack,
  onOpenCompanion,
}: PetStageProps) {
  const hostRef = useRef<HTMLDivElement>(null)
  const modelRef = useRef<Live2DInstance | null>(null)
  const gazeTargetRef = useRef({ x: 0, y: 0 })
  const gazeCurrentRef = useRef({ x: 0, y: 0 })
  const mouthOpenRef = useRef(0)
  const particleIdRef = useRef(0)

  const [modelState, setModelState] = useState<'loading' | 'ready' | 'fallback'>('loading')
  const [isPettingAnim, setIsPettingAnim] = useState(false)
  const [particles, setParticles] = useState<FloatingParticle[]>([])

  const stage = getBondStage(pet.bond)
  const progressPct = getBondProgressPct(pet.bond)
  const days = daysTogether(pet.firstMetAt)
  const accessory = resolveWeatherAccessory(weather)

  // Subscribe to TTS lip-sync mouth openness
  useEffect(() => {
    return subscribeLipSync((mouthOpen) => {
      mouthOpenRef.current = mouthOpen
    })
  }, [])

  // Load Live2D model cleanly
  useEffect(() => {
    if (!live2dEnabled) {
      return
    }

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

        const fitModel = () => {
          if (!hostRef.current || !pixiApp || !modelRef.current) return
          const r = hostRef.current.getBoundingClientRect()
          if (r.width < 20 || r.height < 20) return
          pixiApp.renderer.resize(r.width, r.height)
          const scale = Math.min(r.width / baseW, r.height / baseH) * 1.12
          modelRef.current.scale.set(scale)
          modelRef.current.x = r.width / 2
          modelRef.current.y = r.height * 0.54
        }

        fitModel()
        resizeObserver = new ResizeObserver(fitModel)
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
        // ignore cleanup errors
      }
    }
  }, [live2dEnabled])

  // Sync Live2D expression smoothly
  useEffect(() => {
    const model = modelRef.current
    if (!model) return
    try {
      const expr: ExpressionId = pet.activeExpression
      if (expr === 'default') {
        model.expression('')
      } else {
        model.expression(expr)
      }
    } catch {
      // ignore invalid expression
    }
  }, [pet.activeExpression, modelState])

  const spawnParticle = (symbol: string, clientX?: number, clientY?: number) => {
    const area = hostRef.current?.parentElement
    let x = 50
    let y = 44
    if (area && clientX !== undefined && clientY !== undefined) {
      const rect = area.getBoundingClientRect()
      x = Math.max(16, Math.min(84, ((clientX - rect.left) / Math.max(1, rect.width)) * 100))
      y = Math.max(18, Math.min(76, ((clientY - rect.top) / Math.max(1, rect.height)) * 100))
    }
    const id = ++particleIdRef.current
    setParticles((prev) => [...prev.slice(-4), { id, x, y, symbol }])
    window.setTimeout(() => {
      setParticles((prev) => prev.filter((p) => p.id !== id))
    }, 950)
  }

  const triggerBounce = () => {
    setIsPettingAnim(true)
    window.setTimeout(() => setIsPettingAnim(false), 260)
  }

  const handleTap = (e: React.MouseEvent<HTMLDivElement>) => {
    triggerBounce()
    spawnParticle(stage.level >= 3 ? '🧡' : '✨', e.clientX, e.clientY)
    onPetTap()
  }

  const handleSnack = (snackId: SnackId, emoji: string) => {
    triggerBounce()
    spawnParticle(emoji)
    onGiveSnack(snackId)
  }

  const isRainyVisual = accessory === 'umbrella'

  return (
    <section
      className={`pet-stage-card ${compactMobile ? 'compact' : ''} ${isRainyVisual ? 'rainy-vibe' : ''}`}
      aria-label="寵物互動區"
    >
      <div className="pet-stage-header">
        <span className="stage-tag">
          Lv.{stage.level} {stage.title}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {pomoRunning && (
            <button
              type="button"
              className="ambient-pill"
              onClick={onOpenCompanion}
              title="正在一起專注"
            >
              🍅 {formatMMSS(pomoSecondsLeft)}
            </button>
          )}
          {!pomoRunning && weather.current && (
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
          <button
            type="button"
            className="mobile-stage-toggle"
            onClick={onToggleCompactMobile}
            aria-label={compactMobile ? '展開寵物畫面' : '收起寵物畫面'}
          >
            {compactMobile ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
            {compactMobile ? '看看她' : '收起'}
          </button>
        </div>
      </div>

      <div
        className="pet-canvas-area"
        onClick={handleTap}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            triggerBounce()
            spawnParticle('✨')
            onPetTap()
          }
        }}
        title="輕輕點一下摸摸她的頭"
      >
        {whisper && <div className="whisper-bubble">{whisper}</div>}

        {accessory !== 'none' && (
          <div className="stage-accessory-badge" aria-hidden="true">
            {accessory === 'umbrella' ? '☂️ 撐透明小傘' : '🕶️ 戴小墨鏡'}
          </div>
        )}

        {particles.map((p) => (
          <span
            key={p.id}
            className="float-heart"
            style={{ left: `${p.x}%`, top: `${p.y}%` }}
            aria-hidden="true"
          >
            {p.symbol}
          </span>
        ))}

        <div
          ref={hostRef}
          className={`live2d-mount ${isPettingAnim ? 'petting' : ''}`}
          style={{ display: !live2dEnabled || modelState === 'fallback' ? 'none' : 'flex' }}
        />

        {(!live2dEnabled || modelState === 'fallback') && (
          <div className={`pet-fallback ${isPettingAnim ? 'petting' : ''}`}>
            <img src="./models/ug/icon.png" alt={pet.name} className="pet-fallback-img" />
            <span className="pet-tap-hint">輕點摸摸 {pet.name}</span>
          </div>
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
            onClick={() => {
              triggerBounce()
              spawnParticle(stage.level >= 3 ? '🧡' : '✨')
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
              onClick={() => handleSnack(snack.id, snack.emoji)}
            >
              <span>{snack.emoji}</span> {snack.label}
            </button>
          ))}
          <button
            type="button"
            className="care-btn care-btn-accent"
            onClick={onOpenCompanion}
            title="番茄鐘、喝水、天氣與白噪音"
          >
            <Sparkles size={14} /> 小窩陪伴
          </button>
        </div>
      </div>
    </section>
  )
}
