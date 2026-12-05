import { memo } from 'react'

interface CozyRoomBackdropProps {
  atmosphere: 'morning' | 'day' | 'dusk' | 'rain' | 'night'
  paused?: boolean
}

/**
 * Illustrated Japanese Cozy Room architectural backdrop:
 * Renders a sunlit/rainy/starlit arched window, wooden wainscoting,
 * potted sill plant, warm teacup, streaming sunbeams, and woven floor rug
 * purely in crisp lightweight SVG + CSS (0 network cost, 100% offline).
 */
export const CozyRoomBackdrop = memo(function CozyRoomBackdrop({
  atmosphere,
  paused = false,
}: CozyRoomBackdropProps) {
  const isNight = atmosphere === 'night'
  const isRain = atmosphere === 'rain'
  const isDusk = atmosphere === 'dusk'
  const isMorning = atmosphere === 'morning'

  const skyTop = isNight
    ? '#182236'
    : isRain
      ? '#9fb0bf'
      : isDusk
        ? '#e89074'
        : isMorning
          ? '#ffd7a8'
          : '#a9d6f5'
  const skyMid = isNight
    ? '#253552'
    : isRain
      ? '#bccad4'
      : isDusk
        ? '#f7b98f'
        : isMorning
          ? '#ffecd2'
          : '#d6ecfa'
  const skyBot = isNight
    ? '#34445e'
    : isRain
      ? '#d8e1e6'
      : isDusk
        ? '#fde2be'
        : isMorning
          ? '#fff6e8'
          : '#eef7fc'

  return (
    <div className={`cozy-room-backdrop is-${atmosphere} ${paused ? 'is-paused' : ''}`} aria-hidden="true">
      {/* Subtle architectural upper wall + wooden wainscoting */}
      <div className="room-wall-upper" />
      <div className="room-wall-wainscot" />
      <div className="room-floor-wood" />

      {/* Centered Illustrated Japanese Arch Window */}
      <div className="room-window-frame">
        <svg viewBox="0 0 260 220" className="room-window-svg" preserveAspectRatio="xMidYMid slice">
          <defs>
            <linearGradient id={`sky-${atmosphere}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={skyTop} />
              <stop offset="58%" stopColor={skyMid} />
              <stop offset="100%" stopColor={skyBot} />
            </linearGradient>
            <clipPath id="window-arch-clip">
              <path d="M 22 204 L 22 96 A 108 90 0 0 1 238 96 L 238 204 Z" />
            </clipPath>
          </defs>

          {/* Outer warm wood casing */}
          <path
            d="M 14 208 L 14 96 A 116 98 0 0 1 246 96 L 246 208 Z"
            className="win-casing"
          />

          {/* Sky scene clipped inside window */}
          <g clipPath="url(#window-arch-clip)">
            <rect x="20" y="6" width="220" height="202" fill={`url(#sky-${atmosphere})`} />

            {/* Sun / Moon */}
            {isNight ? (
              <g className="win-celestial">
                <circle cx="182" cy="64" r="18" fill="#fae7b4" opacity="0.92" />
                <circle cx="190" cy="59" r="16" fill={skyTop} />
                <circle cx="72" cy="48" r="1.8" fill="#fff5d6" className="win-star s1" />
                <circle cx="114" cy="36" r="1.5" fill="#fff5d6" className="win-star s2" />
                <circle cx="144" cy="72" r="1.4" fill="#fff5d6" className="win-star s3" />
                <circle cx="88" cy="84" r="1.2" fill="#fff5d6" className="win-star s2" />
                <circle cx="212" cy="92" r="1.5" fill="#fff5d6" className="win-star s1" />
              </g>
            ) : !isRain ? (
              <g className="win-celestial">
                <circle
                  cx={isDusk ? 186 : isMorning ? 82 : 174}
                  cy={isDusk ? 128 : isMorning ? 76 : 62}
                  r={isDusk ? 26 : 22}
                  fill={isDusk ? '#ffd29d' : '#fff6d6'}
                  opacity="0.88"
                />
                <circle
                  cx={isDusk ? 186 : isMorning ? 82 : 174}
                  cy={isDusk ? 128 : isMorning ? 76 : 62}
                  r={isDusk ? 44 : 38}
                  fill={isDusk ? '#ffbe82' : '#fff2c2'}
                  opacity="0.28"
                />
              </g>
            ) : null}

            {/* Soft drifting clouds */}
            {!isNight && (
              <g className="win-clouds" opacity={isRain ? 0.55 : 0.72}>
                <ellipse cx="78" cy="108" rx="34" ry="12" fill="#ffffff" />
                <ellipse cx="96" cy="103" rx="22" ry="11" fill="#ffffff" />
                <ellipse cx="184" cy="88" rx="30" ry="10" fill="#ffffff" />
                <ellipse cx="168" cy="92" rx="20" ry="9" fill="#ffffff" />
              </g>
            )}

            {/* Distant soft hills silhouette */}
            <path
              d="M 18 206 Q 76 164 142 182 T 242 170 L 242 206 Z"
              fill={isNight ? '#1b2638' : isRain ? '#8fa1ad' : isDusk ? '#c98878' : '#b7ccb5'}
              opacity="0.52"
            />
            <path
              d="M 18 206 Q 94 176 168 190 T 244 184 L 244 206 Z"
              fill={isNight ? '#151e2c' : isRain ? '#7d909d' : isDusk ? '#b3766c' : '#9bb89a'}
              opacity="0.62"
            />

            {/* Animated rain lines inside glass */}
            {isRain && (
              <g className="win-rain-group" stroke="rgba(255,255,255,0.58)" strokeWidth="1.4" strokeLinecap="round">
                <line x1="60" y1="30" x2="48" y2="62" />
                <line x1="108" y1="45" x2="96" y2="77" />
                <line x1="158" y1="26" x2="146" y2="58" />
                <line x1="202" y1="54" x2="190" y2="86" />
                <line x1="82" y1="110" x2="70" y2="142" />
                <line x1="142" y1="102" x2="130" y2="134" />
                <line x1="196" y1="118" x2="184" y2="150" />
              </g>
            )}
          </g>

          {/* Window wooden mullions (cross lattice) */}
          <line x1="130" y1="16" x2="130" y2="204" className="win-mullion" strokeWidth="5" />
          <line x1="22" y1="118" x2="238" y2="118" className="win-mullion" strokeWidth="5" />

          {/* Wooden windowsill ledge */}
          <rect x="6" y="200" width="248" height="12" rx="6" className="win-sill" />

          {/* Cute potted houseplant on left sill */}
          <g transform="translate(34, 174)">
            <path d="M 4 14 L 22 14 L 19 27 L 7 27 Z" fill="#d97d60" />
            <rect x="2" y="11" width="22" height="4" rx="2" fill="#e48f73" />
            <path d="M 13 12 Q 4 2 8 -3 Q 15 1 13 12 Z" fill="#6f9b74" />
            <path d="M 13 12 Q 22 0 19 -5 Q 12 0 13 12 Z" fill="#82ae86" />
            <path d="M 13 12 Q 13 0 13 -7" stroke="#5b8660" strokeWidth="1.5" fill="none" />
          </g>

          {/* Warm ceramic tea mug on right sill */}
          <g transform="translate(198, 183)">
            <rect x="0" y="4" width="16" height="13" rx="3.5" fill="#fffaf2" stroke="#d9c8b4" strokeWidth="1.2" />
            <path d="M 16 7 C 21 7, 21 14, 16 14" fill="none" stroke="#d9c8b4" strokeWidth="1.8" />
            <path d="M 5 1 Q 7 -3 5 -6" fill="none" stroke="rgba(255,255,255,0.65)" strokeWidth="1.2" strokeLinecap="round" className="mug-steam" />
            <path d="M 11 1 Q 13 -3 11 -6" fill="none" stroke="rgba(255,255,255,0.55)" strokeWidth="1.2" strokeLinecap="round" className="mug-steam s2" />
          </g>
        </svg>

        {/* Diagonal sunbeams streaming into room */}
        {(isMorning || atmosphere === 'day' || isDusk) && (
          <div className="room-sunbeams" />
        )}
      </div>

      {/* Woven Cream Circular Floor Rug beneath Aibo */}
      <div className="room-woven-rug" />
    </div>
  )
})
