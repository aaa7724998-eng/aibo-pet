import { useCallback, useEffect, useRef, useState } from 'react'

interface SpeechRecognitionAlternativeLike {
  transcript: string
}

interface SpeechRecognitionResultLike {
  isFinal: boolean
  length: number
  [index: number]: SpeechRecognitionAlternativeLike
}

interface SpeechRecognitionEventLike {
  resultIndex: number
  results: {
    length: number
    [index: number]: SpeechRecognitionResultLike
  }
}

interface SpeechRecognitionErrorEventLike {
  error: string
}

interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  onstart: (() => void) | null
  onend: (() => void) | null
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike

type WindowWithSpeech = Window & {
  SpeechRecognition?: SpeechRecognitionCtor
  webkitSpeechRecognition?: SpeechRecognitionCtor
}

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as WindowWithSpeech
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

function mapSpeechError(code: string): string | null {
  if (code === 'aborted') return null
  if (code === 'not-allowed' || code === 'service-not-allowed') {
    return '需要開啟麥克風權限才能使用語音輸入喔'
  }
  if (code === 'no-speech') {
    return '剛剛沒有聽到聲音，可以再試一次看看'
  }
  if (code === 'audio-capture') {
    return '找不到可用的麥克風裝置'
  }
  return '語音輸入暫時連不上，等一下再試試看'
}

export interface UseSpeechInputParams {
  lang?: string
  onFinalText: (text: string) => void
  onError?: (message: string) => void
}

/**
 * Wraps the browser / Android WebView Web Speech API (`SpeechRecognition` / `webkitSpeechRecognition`)
 * with graceful feature detection and clean lifecycle cleanup.
 */
export function useSpeechInput({ lang = 'zh-TW', onFinalText, onError }: UseSpeechInputParams) {
  const isSupported = Boolean(getSpeechRecognitionCtor())
  const [isListening, setIsListening] = useState(false)
  const [interimText, setInterimText] = useState('')

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const isListeningRef = useRef(false)
  const onFinalTextRef = useRef(onFinalText)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onFinalTextRef.current = onFinalText
    onErrorRef.current = onError
  }, [onFinalText, onError])

  useEffect(() => {
    return () => {
      recognitionRef.current?.abort()
      recognitionRef.current = null
      isListeningRef.current = false
    }
  }, [])

  const stopListening = useCallback(() => {
    const rec = recognitionRef.current
    if (rec) {
      try {
        rec.stop()
      } catch {
        // ignore already-stopped state
      }
    }
    recognitionRef.current = null
    isListeningRef.current = false
    setIsListening(false)
    setInterimText('')
  }, [])

  const toggleListening = useCallback(() => {
    if (isListeningRef.current) {
      stopListening()
      return
    }
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) return

    const rec = new Ctor()
    rec.lang = lang
    rec.continuous = false
    rec.interimResults = true

    rec.onstart = () => {
      isListeningRef.current = true
      setIsListening(true)
      setInterimText('')
    }

    rec.onresult = (ev) => {
      let interimChunk = ''
      let finalChunk = ''
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i]
        const transcript = res?.[0]?.transcript ?? ''
        if (!transcript) continue
        if (res.isFinal) finalChunk += transcript
        else interimChunk += transcript
      }
      setInterimText(interimChunk.trim())
      const cleanFinal = finalChunk.trim()
      if (cleanFinal) {
        setInterimText('')
        onFinalTextRef.current(cleanFinal)
      }
    }

    rec.onerror = (ev) => {
      const msg = mapSpeechError(ev.error)
      if (msg) onErrorRef.current?.(msg)
      recognitionRef.current = null
      isListeningRef.current = false
      setIsListening(false)
      setInterimText('')
    }

    rec.onend = () => {
      recognitionRef.current = null
      isListeningRef.current = false
      setIsListening(false)
      setInterimText('')
    }

    recognitionRef.current = rec
    try {
      rec.start()
      if (!isListeningRef.current) {
        isListeningRef.current = true
        setIsListening(true)
      }
    } catch {
      recognitionRef.current = null
      isListeningRef.current = false
      setIsListening(false)
      onErrorRef.current?.('目前無法啟動語音輸入')
    }
  }, [lang, stopListening])

  return {
    isSupported,
    isListening,
    interimText,
    toggleListening,
    stopListening,
  }
}
