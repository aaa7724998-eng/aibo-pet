import type { ChatImage } from '../types/pet'
import { uid } from './id'

/**
 * Reads a user-selected photo and downscales/compresses large phone images (<= 960px JPEG)
 * so Gemini multimodal uploads stay fast and IndexedDB storage stays compact.
 */
export async function compressImageFile(file: File, maxDim = 960, quality = 0.78): Promise<ChatImage | null> {
  if (!file.type.startsWith('image/')) return null

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error('讀取圖片失敗'))
    reader.readAsDataURL(file)
  })

  if (!dataUrl) return null

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image()
      el.onload = () => resolve(el)
      el.onerror = () => reject(new Error('圖片解碼失敗'))
      el.src = dataUrl
    })

    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1))
    const width = Math.max(1, Math.round((img.width || 1) * scale))
    const height = Math.max(1, Math.round((img.height || 1) * scale))

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 不可用')
    ctx.drawImage(img, 0, 0, width, height)

    const outMime = 'image/jpeg'
    const compressedUrl = canvas.toDataURL(outMime, quality)
    const commaIdx = compressedUrl.indexOf(',')
    if (commaIdx === -1) return null

    return {
      id: uid('img'),
      mimeType: outMime,
      base64: compressedUrl.slice(commaIdx + 1),
      previewUrl: compressedUrl,
    }
  } catch {
    // Fallback to raw image if canvas compression is unavailable
    const commaIdx = dataUrl.indexOf(',')
    if (commaIdx === -1) return null
    return {
      id: uid('img'),
      mimeType: file.type || 'image/jpeg',
      base64: dataUrl.slice(commaIdx + 1),
      previewUrl: dataUrl,
    }
  }
}
