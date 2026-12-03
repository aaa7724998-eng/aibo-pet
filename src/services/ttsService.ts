import { Capacitor } from '@capacitor/core'
import { speakNativeTts, stopNativeTts, subscribeNativeTtsState } from './backgroundBridge'

export interface SpeakOptions {
  rate?: number
  pitch?: number
  turnId?: string
}

type LipSyncListener = (mouthOpen: number, speaking: boolean, turnId: string | null) => void

const listeners = new Set<LipSyncListener>()
let activeSpeaking = false
let activeTurnId: string | null = null
let lipTimer: number | null = null
let nativeFallbackTimer: number | null = null
let phase = 0
let syllableBoost = 0
let nativeSubscribed = false

export function prepareTextForSpeech(raw: string): string {
  if (!raw) return ''
  return raw
    .replace(/\|\|\|/g, '，')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/[*_~#>|]/g, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\uFE0F|\u200D/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260)
}

function notify(mouthOpen: number) {
  for (const fn of listeners) {
    fn(mouthOpen, activeSpeaking, activeTurnId)
  }
}

function startLipSync() {
  if (typeof window === 'undefined') return
  stopLipSync(false)
  phase = 0
  lipTimer = window.setInterval(() => {
    if (!activeSpeaking) {
      stopLipSync(true)
      return
    }
    phase += 0.42
    const wave =
      0.3 +
      0.24 * Math.sin(phase) +
      0.15 * Math.sin(phase * 2.3 + 0.6) +
      0.09 * Math.sin(phase * 0.65)
    syllableBoost *= 0.72
    notify(Math.max(0.06, Math.min(0.92, wave + syllableBoost)))
  }, 55)
}

function stopLipSync(emitZero = true) {
  if (lipTimer !== null && typeof window !== 'undefined') {
    window.clearInterval(lipTimer)
    lipTimer = null
  }
  if (nativeFallbackTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(nativeFallbackTimer)
    nativeFallbackTimer = null
  }
  syllableBoost = 0
  if (emitZero) notify(0)
}

function finishSpeaking() {
  activeSpeaking = false
  activeTurnId = null
  stopLipSync(true)
}

function ensureNativeListener() {
  if (nativeSubscribed || !Capacitor.isNativePlatform()) return
  nativeSubscribed = true
  void subscribeNativeTtsState((speaking) => {
    if (!speaking && activeSpeaking) {
      finishSpeaking()
    }
  })
}

function pickBestZhVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null
  const voices = window.speechSynthesis.getVoices()
  if (!voices || voices.length === 0) return null

  const zhTw = voices.filter((v) => /zh[-_]tw/i.test(v.lang))
  if (zhTw.length > 0) {
    return (
      zhTw.find((v) => /hsiaochen|meijia|google|yating|female|自然|台灣/i.test(v.name)) ?? zhTw[0]
    )
  }
  const zhAny = voices.filter((v) => /^zh/i.test(v.lang))
  return zhAny[0] ?? null
}

export function isTtsSupported(): boolean {
  if (Capacitor.isNativePlatform()) return true
  return typeof window !== 'undefined' && 'speechSynthesis' in window
}

export function subscribeLipSync(listener: LipSyncListener): () => void {
  listeners.add(listener)
  listener(0, activeSpeaking, activeTurnId)
  return () => {
    listeners.delete(listener)
  }
}

export function stopPetSpeech(): void {
  if (Capacitor.isNativePlatform()) {
    void stopNativeTts()
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }
  finishSpeaking()
}

export function speakPetText(rawText: string, options: SpeakOptions = {}): boolean {
  const text = prepareTextForSpeech(rawText)
  if (!text || !isTtsSupported()) return false

  stopPetSpeech()

  if (Capacitor.isNativePlatform()) {
    ensureNativeListener()
    activeSpeaking = true
    activeTurnId = options.turnId ?? null
    startLipSync()
    const rate = Math.max(0.75, Math.min(1.5, options.rate ?? 1.04))
    const pitch = Math.max(0.75, Math.min(1.4, options.pitch ?? 1.1))
    // Safety fallback timer in case Android TTS engine skips onDone
    const estMs = Math.max(2000, Math.min(28000, Math.round((text.length * 240) / rate) + 1200))
    nativeFallbackTimer = window.setTimeout(() => {
      if (activeSpeaking) finishSpeaking()
    }, estMs)
    void speakNativeTts(text, rate, pitch).then((ok) => {
      if (!ok) finishSpeaking()
    })
    return true
  }

  try {
    const utter = new SpeechSynthesisUtterance(text)
    utter.lang = 'zh-TW'
    utter.rate = Math.max(0.7, Math.min(1.5, options.rate ?? 1.04))
    utter.pitch = Math.max(0.7, Math.min(1.4, options.pitch ?? 1.1))
    const voice = pickBestZhVoice()
    if (voice) utter.voice = voice

    activeSpeaking = true
    activeTurnId = options.turnId ?? null
    startLipSync()

    utter.onboundary = () => {
      syllableBoost = 0.22
    }
    utter.onend = () => finishSpeaking()
    utter.onerror = () => finishSpeaking()

    window.speechSynthesis.speak(utter)
    return true
  } catch {
    finishSpeaking()
    return false
  }
}
