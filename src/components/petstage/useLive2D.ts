import { useEffect, useRef, useState } from 'react'
import { subscribeLipSync } from '../../services/ttsService'
import type { ExpressionId } from '../../types/pet'
import type { Live2DInstance, ModelState, PixiAppInstance, PixiWindow } from './types'

interface UseLive2DOptions {
  isVisible: boolean
  live2dEnabled: boolean
  activeExpression: ExpressionId
}

/**
 * Owns the PixiJS + Live2D lifecycle (init once, pause/resume on visibility,
 * gaze/lip-sync loop, expression sync). Effect order and deps are kept identical
 * to the original inline implementation in PetStage.
 */
export function useLive2D({ isVisible, live2dEnabled, activeExpression }: UseLive2DOptions) {
  const hostRef = useRef<HTMLDivElement>(null)
  const pixiAppRef = useRef<PixiAppInstance | null>(null)
  const modelRef = useRef<Live2DInstance | null>(null)
  const fitModelRef = useRef<(() => void) | null>(null)
  const gazeRafRef = useRef<number>(0)
  const visibleRef = useRef(isVisible)
  const gazeTargetRef = useRef({ x: 0, y: 0 })
  const gazeCurrentRef = useRef({ x: 0, y: 0 })
  const mouthOpenRef = useRef(0)

  const [modelState, setModelState] = useState<ModelState>('loading')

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
      const expr: ExpressionId = activeExpression
      if (expr === 'default') model.expression('')
      else model.expression(expr)
    } catch {
      // ignore
    }
  }, [activeExpression, modelState])

  return { hostRef, modelState }
}
