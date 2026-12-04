import type { WeatherCondition } from '../types/pet'

export interface ScenicPalette {
  skyTop: string
  skyMid: string
  skyBottom: string
  hillBack: string
  hillFront: string
  accent: string
  scene: 'balcony' | 'street' | 'park' | 'coast' | 'mountain' | 'snow' | 'sakura' | 'starry'
  isNight?: boolean
}

function loadImg(src: string): Promise<HTMLImageElement | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => resolve(null)
    img.src = src
  })
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const chars = Array.from(text.trim())
  const lines: string[] = []
  let line = ''
  for (const ch of chars) {
    const test = line + ch
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line)
      line = ch
      if (lines.length >= maxLines) break
    } else {
      line = test
    }
  }
  if (line && lines.length < maxLines) lines.push(line)
  return lines
}

function drawPostmarkStamp(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  dateLabel: string,
  placeShort: string
) {
  ctx.save()
  ctx.translate(cx, cy)
  ctx.rotate(-0.14)
  ctx.strokeStyle = 'rgba(217, 120, 98, 0.72)'
  ctx.lineWidth = 2.2
  ctx.beginPath()
  ctx.arc(0, 0, 38, 0, Math.PI * 2)
  ctx.stroke()

  ctx.setLineDash([4, 3])
  ctx.beginPath()
  ctx.arc(0, 0, 31, 0, Math.PI * 2)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.fillStyle = 'rgba(181, 83, 62, 0.86)'
  ctx.textAlign = 'center'
  ctx.font = '700 11px system-ui, sans-serif'
  ctx.fillText('AIBO POST', 0, -9)
  ctx.font = '700 12px system-ui, sans-serif'
  ctx.fillText(dateLabel, 0, 6)
  ctx.font = '600 10px system-ui, sans-serif'
  ctx.fillText(placeShort.slice(0, 6), 0, 20)
  ctx.restore()
}

async function drawAiboSticker(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  badgeEmoji: string
) {
  const avatar = await loadImg('./models/ug/icon.png')
  ctx.save()
  ctx.shadowColor = 'rgba(61, 50, 43, 0.24)'
  ctx.shadowBlur = 14
  ctx.shadowOffsetY = 5

  // Cream Polaroid sticker border
  ctx.beginPath()
  ctx.arc(cx, cy, radius + 6, 0, Math.PI * 2)
  ctx.fillStyle = '#FFFDF9'
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, radius, 0, Math.PI * 2)
  ctx.clip()
  if (avatar) {
    ctx.drawImage(avatar, cx - radius, cy - radius, radius * 2, radius * 2)
  } else {
    ctx.fillStyle = '#FCEAE3'
    ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2)
    ctx.fillStyle = '#D97862'
    ctx.font = `700 ${Math.round(radius * 0.9)}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('🐾', cx, cy)
  }
  ctx.restore()

  // Tiny accessory / backpack badge
  if (badgeEmoji) {
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx - radius * 0.72, cy - radius * 0.68, 17, 0, Math.PI * 2)
    ctx.fillStyle = '#FFFDF9'
    ctx.fill()
    ctx.strokeStyle = 'rgba(217, 120, 98, 0.35)'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.font = '18px system-ui, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(badgeEmoji, cx - radius * 0.72, cy - radius * 0.65)
    ctx.restore()
  }
}

/**
 * Composites a real user-taken photo into a cozy Polaroid postcard
 * with Aibo peeking in the corner, weather badge, postmark stamp, and caption.
 */
export async function renderPhotoPolaroid(params: {
  photoDataUrl: string
  placeLabel: string
  dateLabel: string
  weatherLabel: string
  weatherCondition?: WeatherCondition
  caption: string
  petName: string
}): Promise<string> {
  if (typeof document === 'undefined') return params.photoDataUrl
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 790
  const ctx = canvas.getContext('2d')
  if (!ctx) return params.photoDataUrl

  // Warm cream Polaroid paper
  ctx.fillStyle = '#FFFDF9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  // Subtle paper border
  ctx.strokeStyle = '#EDE2D6'
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4)

  // Photo frame
  const px = 34
  const py = 36
  const pw = canvas.width - 68
  const ph = 540
  const photo = await loadImg(params.photoDataUrl)

  ctx.save()
  drawRoundedRect(ctx, px, py, pw, ph, 20)
  ctx.clip()
  if (photo) {
    const scale = Math.max(pw / photo.width, ph / photo.height)
    const dw = photo.width * scale
    const dh = photo.height * scale
    ctx.drawImage(photo, px + (pw - dw) / 2, py + (ph - dh) / 2, dw, dh)
  } else {
    ctx.fillStyle = '#EFE6DC'
    ctx.fillRect(px, py, pw, ph)
  }
  // Soft warm bottom vignette for readability
  const vig = ctx.createLinearGradient(0, py + ph - 120, 0, py + ph)
  vig.addColorStop(0, 'rgba(0,0,0,0)')
  vig.addColorStop(1, 'rgba(36, 26, 20, 0.28)')
  ctx.fillStyle = vig
  ctx.fillRect(px, py + ph - 120, pw, 120)
  ctx.restore()

  // Aibo sticker peeking at bottom-right of the photo
  const badge =
    params.weatherCondition === 'rainy' || params.weatherCondition === 'storm'
      ? '☂️'
      : params.weatherCondition === 'sunny'
        ? '🕶️'
        : '🎒'
  await drawAiboSticker(ctx, px + pw - 68, py + ph - 62, 54, badge)

  // Vintage postmark in top-right of caption footer
  drawPostmarkStamp(ctx, canvas.width - 82, py + ph + 106, params.dateLabel, params.placeLabel)

  // Caption area
  ctx.fillStyle = '#3D322B'
  ctx.font = '600 21px "Noto Sans TC", system-ui, sans-serif'
  ctx.textAlign = 'left'
  const lines = wrapTextLines(ctx, params.caption, canvas.width - 195, 3)
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, 42, py + ph + 56 + idx * 32)
  })

  // Footer metadata line
  ctx.fillStyle = '#8C7A6E'
  ctx.font = '600 15px system-ui, sans-serif'
  const meta = `${params.dateLabel}  ·  📍 ${params.placeLabel}${params.weatherLabel ? `  ·  ${params.weatherLabel}` : ''}  ·  with ${params.petName}`
  ctx.fillText(meta.slice(0, 48), 42, canvas.height - 34)

  try {
    return canvas.toDataURL('image/jpeg', 0.84)
  } catch {
    return params.photoDataUrl
  }
}

/**
 * Renders a charming offline-safe illustrated postcard for Aibo's solo backpack trips.
 */
export async function renderScenicPostcard(params: {
  palette: ScenicPalette
  placeLabel: string
  regionLabel: string
  dateLabel: string
  caption: string
  souvenirEmoji: string
  petName: string
}): Promise<string> {
  if (typeof document === 'undefined') return ''
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 520
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''

  const { palette } = params

  // Postcard frame
  ctx.fillStyle = '#FFFDF9'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.strokeStyle = '#EBDED2'
  ctx.lineWidth = 4
  ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4)

  const x = 28
  const y = 28
  const w = canvas.width - 56
  const h = 326

  ctx.save()
  drawRoundedRect(ctx, x, y, w, h, 20)
  ctx.clip()

  // Layered sky gradient
  const sky = ctx.createLinearGradient(0, y, 0, y + h)
  sky.addColorStop(0, palette.skyTop)
  sky.addColorStop(0.55, palette.skyMid)
  sky.addColorStop(1, palette.skyBottom)
  ctx.fillStyle = sky
  ctx.fillRect(x, y, w, h)

  // Sun / Moon / Stars / Aurora
  if (palette.isNight || palette.scene === 'starry') {
    ctx.fillStyle = 'rgba(255, 250, 224, 0.85)'
    for (let i = 0; i < 34; i++) {
      const sx = x + ((i * 89 + 23) % w)
      const sy = y + ((i * 53 + 17) % Math.round(h * 0.56))
      const sr = (i % 3) * 0.7 + 1.1
      ctx.beginPath()
      ctx.arc(sx, sy, sr, 0, Math.PI * 2)
      ctx.fill()
    }
    // Soft moon
    ctx.beginPath()
    ctx.arc(x + w * 0.22, y + 72, 26, 0, Math.PI * 2)
    ctx.fillStyle = 'rgba(255, 245, 210, 0.92)'
    ctx.fill()
  } else {
    // Warm sun glow
    const sunX = x + w * 0.72
    const sunY = y + 84
    const glow = ctx.createRadialGradient(sunX, sunY, 8, sunX, sunY, 96)
    glow.addColorStop(0, 'rgba(255, 249, 232, 0.95)')
    glow.addColorStop(0.4, 'rgba(255, 234, 198, 0.42)')
    glow.addColorStop(1, 'rgba(255, 234, 198, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(sunX - 100, sunY - 100, 200, 200)
    ctx.beginPath()
    ctx.arc(sunX, sunY, 26, 0, Math.PI * 2)
    ctx.fillStyle = '#FFF7DE'
    ctx.fill()
  }

  // Distant landscape layer
  ctx.fillStyle = palette.hillBack
  ctx.beginPath()
  ctx.moveTo(x, y + h)
  if (palette.scene === 'coast') {
    ctx.lineTo(x, y + h * 0.64)
    ctx.quadraticCurveTo(x + w * 0.25, y + h * 0.58, x + w * 0.55, y + h * 0.65)
    ctx.quadraticCurveTo(x + w * 0.8, y + h * 0.71, x + w, y + h * 0.62)
  } else if (palette.scene === 'street' || palette.scene === 'balcony') {
    ctx.lineTo(x, y + h * 0.68)
    for (let i = 0; i < 8; i++) {
      const bx = x + i * (w / 8)
      const bh = 46 + ((i * 29) % 58)
      ctx.lineTo(bx, y + h - bh)
      ctx.lineTo(bx + w / 8 - 6, y + h - bh)
      ctx.lineTo(bx + w / 8 - 6, y + h * 0.74)
    }
  } else {
    ctx.lineTo(x, y + h * 0.68)
    ctx.quadraticCurveTo(x + w * 0.24, y + h * 0.42, x + w * 0.52, y + h * 0.62)
    ctx.quadraticCurveTo(x + w * 0.78, y + h * 0.45, x + w, y + h * 0.64)
  }
  ctx.lineTo(x + w, y + h)
  ctx.closePath()
  ctx.fill()

  // Foreground gentle ground / wave layer
  ctx.fillStyle = palette.hillFront
  ctx.beginPath()
  ctx.moveTo(x, y + h)
  ctx.lineTo(x, y + h * 0.79)
  ctx.quadraticCurveTo(x + w * 0.35, y + h * 0.71, x + w * 0.68, y + h * 0.8)
  ctx.quadraticCurveTo(x + w * 0.88, y + h * 0.85, x + w, y + h * 0.76)
  ctx.lineTo(x + w, y + h)
  ctx.closePath()
  ctx.fill()

  // Ambient particles (snow / sakura / warm fireflies)
  if (palette.scene === 'snow' || palette.scene === 'sakura') {
    ctx.fillStyle = palette.scene === 'snow' ? 'rgba(255,255,255,0.82)' : 'rgba(255, 214, 224, 0.85)'
    for (let i = 0; i < 26; i++) {
      const px = x + ((i * 71 + 19) % w)
      const py = y + ((i * 47 + 11) % h)
      ctx.beginPath()
      ctx.ellipse(px, py, palette.scene === 'snow' ? 3 : 5, 3, i * 0.5, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // Location ribbon top-left
  ctx.fillStyle = 'rgba(255, 253, 249, 0.86)'
  drawRoundedRect(ctx, x + 16, y + 16, Math.min(280, params.placeLabel.length * 18 + 52), 34, 17)
  ctx.fill()
  ctx.fillStyle = '#3D322B'
  ctx.font = '700 14px system-ui, sans-serif'
  ctx.textAlign = 'left'
  ctx.fillText(`📍 ${params.placeLabel}`, x + 28, y + 38)

  ctx.restore()

  // Aibo peeking in bottom-right of illustration with backpack
  await drawAiboSticker(ctx, x + w - 62, y + h - 54, 48, params.souvenirEmoji || '🎒')

  // Postmark stamp
  drawPostmarkStamp(ctx, canvas.width - 78, y + h + 84, params.dateLabel, params.regionLabel)

  // Caption lines
  ctx.fillStyle = '#3D322B'
  ctx.font = '600 19px "Noto Sans TC", system-ui, sans-serif'
  ctx.textAlign = 'left'
  const lines = wrapTextLines(ctx, params.caption, canvas.width - 185, 3)
  lines.forEach((ln, idx) => {
    ctx.fillText(ln, 34, y + h + 44 + idx * 29)
  })

  // Footer line
  ctx.fillStyle = '#8C7A6E'
  ctx.font = '600 13.5px system-ui, sans-serif'
  ctx.fillText(
    `${params.dateLabel}  ·  ${params.regionLabel}  ·  ${params.petName} 寄回的小明信片`,
    34,
    canvas.height - 22
  )

  try {
    return canvas.toDataURL('image/jpeg', 0.85)
  } catch {
    return ''
  }
}
