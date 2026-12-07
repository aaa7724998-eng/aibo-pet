import type { FloatingParticle } from './types'

export function ParticleLayer({ particles }: { particles: FloatingParticle[] }) {
  return (
    <>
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
    </>
  )
}
