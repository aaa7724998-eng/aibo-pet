// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSpeechInput } from './useSpeechInput'

type MockWindow = Window & {
  SpeechRecognition?: unknown
  webkitSpeechRecognition?: unknown
}

afterEach(() => {
  const w = window as MockWindow
  delete w.SpeechRecognition
  delete w.webkitSpeechRecognition
  vi.restoreAllMocks()
})

describe('useSpeechInput', () => {
  it('reports isSupported=false when browser has no SpeechRecognition', () => {
    const { result } = renderHook(() =>
      useSpeechInput({ onFinalText: vi.fn(), onError: vi.fn() })
    )
    expect(result.current.isSupported).toBe(false)
    expect(result.current.isListening).toBe(false)
    act(() => result.current.toggleListening())
    expect(result.current.isListening).toBe(false)
  })

  it('handles start, interim/final transcript, permission error, stop, and unmount abort via webkitSpeechRecognition', () => {
    const startSpy = vi.fn()
    const stopSpy = vi.fn()
    const abortSpy = vi.fn()

    interface MockRec {
      lang: string
      continuous: boolean
      interimResults: boolean
      onstart: (() => void) | null
      onend: (() => void) | null
      onresult: ((ev: unknown) => void) | null
      onerror: ((ev: { error: string }) => void) | null
      start: () => void
      stop: () => void
      abort: () => void
    }

    const instances: MockRec[] = []
    function FakeSpeechRecognition(this: unknown) {
      const rec: MockRec = {
        lang: '',
        continuous: false,
        interimResults: false,
        onstart: null,
        onend: null,
        onresult: null,
        onerror: null,
        start() {
          startSpy()
          rec.onstart?.()
        },
        stop() {
          stopSpy()
          rec.onend?.()
        },
        abort() {
          abortSpy()
        },
      }
      instances.push(rec)
      return rec
    }

    ;(window as MockWindow).webkitSpeechRecognition = FakeSpeechRecognition
    const onFinalText = vi.fn()
    const onError = vi.fn()

    const { result, unmount } = renderHook(() => useSpeechInput({ onFinalText, onError }))
    expect(result.current.isSupported).toBe(true)

    act(() => result.current.toggleListening())
    const active = instances[0]
    expect(startSpy).toHaveBeenCalledTimes(1)
    expect(result.current.isListening).toBe(true)
    expect(active.lang).toBe('zh-TW')
    expect(active.interimResults).toBe(true)

    act(() => {
      active.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: false, length: 1, 0: { transcript: '今天好想' } },
        },
      })
    })
    expect(result.current.interimText).toBe('今天好想')

    act(() => {
      active.onresult?.({
        resultIndex: 0,
        results: {
          length: 1,
          0: { isFinal: true, length: 1, 0: { transcript: '今天好想吃拉麵' } },
        },
      })
    })
    expect(result.current.interimText).toBe('')
    expect(onFinalText).toHaveBeenCalledWith('今天好想吃拉麵')

    act(() => {
      active.onerror?.({ error: 'not-allowed' })
    })
    expect(onError).toHaveBeenCalledWith('需要開啟麥克風權限才能使用語音輸入喔')
    expect(result.current.isListening).toBe(false)

    act(() => result.current.toggleListening())
    expect(result.current.isListening).toBe(true)
    act(() => result.current.stopListening())
    expect(stopSpy).toHaveBeenCalledTimes(1)
    expect(result.current.isListening).toBe(false)

    act(() => result.current.toggleListening())
    unmount()
    expect(abortSpy).toHaveBeenCalledTimes(1)
  })
})
