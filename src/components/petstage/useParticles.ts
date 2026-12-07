import { useRef, useState, type RefObject } from 'react'
import type { FloatingParticle } from './types'

export function useParticles(hostRef: RefObject<HTMLDivElement | null>, stageLevel: number) {
  const particleIdRef = useRef(0)
  const [particles, setParticles] = useState<FloatingParticle[]>([])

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

  const pickTapSymbol = () => {
    const pool = stageLevel >= 3 ? ['🧡', '✨', '🤍', '🐾'] : ['✨', '🤍', '🐾']
    return pool[particleIdRef.current % pool.length]
  }

  return { particles, spawnParticle, pickTapSymbol }
}
