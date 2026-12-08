import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Keeps the chat viewport glued to the bottom when typing, opening the mobile keyboard,
 * attaching/uploading photos, or receiving streamed multi-bubbles—without jumping upward.
 * Also toggles `data-keyboard="open"` on `:root` so mobile CSS hides the floating bottom dock
 * and drops its 84px composer offset while the soft keyboard is active.
 */
export function useChatScrollPin(deps: {
  turnCount: number
  lastTurnKey: string
  isReplying: boolean
  pendingImageCount: number
}) {
  const { turnCount, lastTurnKey, isReplying, pendingImageCount } = deps
  const scrollRef = useRef<HTMLDivElement>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  const isNearBottomRef = useRef(true)
  const suppressAutoPinRef = useRef(false)
  const composerFocusedRef = useRef(false)
  const pendingPrependRef = useRef<{
    prevHeight: number
    prevTop: number
    prevTurnCount: number
  } | null>(null)
  const prependFallbackTimerRef = useRef<number | null>(null)
  const [showScrollBottom, setShowScrollBottom] = useState(false)

  const pinBottomNow = useCallback((smooth = false) => {
    const el = scrollRef.current
    if (!el) return
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [])

  const pinBottomAfterLayout = useCallback(() => {
    if (suppressAutoPinRef.current) return
    if (typeof window === 'undefined' || !window.requestAnimationFrame) {
      pinBottomNow(false)
      return
    }
    window.requestAnimationFrame(() => {
      if (isNearBottomRef.current && !suppressAutoPinRef.current) {
        pinBottomNow(false)
      }
    })
  }, [pinBottomNow])

  const forcePinBottom = useCallback(() => {
    pendingPrependRef.current = null
    isNearBottomRef.current = true
    suppressAutoPinRef.current = false
    setShowScrollBottom(false)
    pinBottomNow(false)
    pinBottomAfterLayout()
  }, [pinBottomAfterLayout, pinBottomNow])

  const setComposerFocused = useCallback(
    (focused: boolean) => {
      composerFocusedRef.current = focused
      if (typeof window === 'undefined') return
      const isMobile = window.innerWidth <= 860
      if (focused && isMobile) {
        document.documentElement.dataset.keyboard = 'open'
        if (window.scrollY !== 0) window.scrollTo(0, 0)
        forcePinBottom()
      } else if (!focused) {
        // Delay slightly so send-button tap registers cleanly before bottom dock returns
        window.setTimeout(() => {
          if (composerFocusedRef.current) return
          const vv = window.visualViewport
          const keyboardStillOpen = vv ? window.innerHeight - vv.height > 130 : false
          if (!keyboardStillOpen) {
            delete document.documentElement.dataset.keyboard
          }
        }, 140)
      }
    },
    [forcePinBottom]
  )

  const handleScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    isNearBottomRef.current = distFromBottom < 120
    setShowScrollBottom(distFromBottom > 180)
  }, [])

  // Initial mount: snap directly to bottom
  useEffect(() => {
    pinBottomNow(false)
  }, [pinBottomNow])

  // New turns / streaming bubbles / photo previews — or restore anchor after sync/async prepend
  useEffect(() => {
    const anchor = pendingPrependRef.current
    if (anchor && turnCount > anchor.prevTurnCount) {
      pendingPrependRef.current = null
      if (prependFallbackTimerRef.current !== null) {
        window.clearTimeout(prependFallbackTimerRef.current)
        prependFallbackTimerRef.current = null
      }
      const el = scrollRef.current
      if (el) {
        el.scrollTop = anchor.prevTop + Math.max(0, el.scrollHeight - anchor.prevHeight)
      }
      window.requestAnimationFrame(() => {
        if (el) {
          el.scrollTop = anchor.prevTop + Math.max(0, el.scrollHeight - anchor.prevHeight)
        }
        suppressAutoPinRef.current = false
      })
      return
    }
    if (suppressAutoPinRef.current) return
    if (isNearBottomRef.current || isReplying) {
      pinBottomNow(false)
      pinBottomAfterLayout()
    }
  }, [turnCount, lastTurnKey, isReplying, pendingImageCount, pinBottomNow, pinBottomAfterLayout])

  // Mobile soft keyboard & VisualViewport guard (stops iOS/Android WebView from pushing chat upward or showing dock over composer)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport
    let baselineHeight = window.innerHeight

    const syncViewport = () => {
      const currentH = vv ? vv.height : window.innerHeight
      if (currentH > baselineHeight) baselineHeight = currentH
      if (vv && currentH > 200) {
        document.documentElement.style.setProperty('--app-vh', `${Math.round(currentH)}px`)
      }
      const isMobile = window.innerWidth <= 860
      const keyboardOpen =
        isMobile && (baselineHeight - currentH > 110 || composerFocusedRef.current)
      if (keyboardOpen) {
        document.documentElement.dataset.keyboard = 'open'
      } else {
        delete document.documentElement.dataset.keyboard
      }
      // Prevent outer page scroll when mobile WebView focuses textarea or returns from file picker
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0)
      }
      if (isNearBottomRef.current) {
        pinBottomAfterLayout()
      }
    }

    syncViewport()
    vv?.addEventListener('resize', syncViewport)
    vv?.addEventListener('scroll', syncViewport)
    window.addEventListener('resize', syncViewport)

    return () => {
      vv?.removeEventListener('resize', syncViewport)
      vv?.removeEventListener('scroll', syncViewport)
      window.removeEventListener('resize', syncViewport)
      delete document.documentElement.dataset.keyboard
      document.documentElement.style.removeProperty('--app-vh')
      if (prependFallbackTimerRef.current !== null) {
        window.clearTimeout(prependFallbackTimerRef.current)
      }
    }
  }, [pinBottomAfterLayout])

  // ResizeObserver on scroll viewport & composer (catches multiline textarea growth & photo preview collapse)
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (isNearBottomRef.current && !suppressAutoPinRef.current) {
        pinBottomNow(false)
      }
    })
    if (scrollRef.current) observer.observe(scrollRef.current)
    if (composerRef.current) observer.observe(composerRef.current)
    return () => observer.disconnect()
  }, [pinBottomNow])

  // Preserves exact reading scroll position when loading older turns at the top (sync or async IDB)
  const preserveScrollOnPrepend = useCallback(
    (prependFn: () => void) => {
      const el = scrollRef.current
      if (!el) {
        prependFn()
        return
      }
      pendingPrependRef.current = {
        prevHeight: el.scrollHeight,
        prevTop: el.scrollTop,
        prevTurnCount: turnCount,
      }
      suppressAutoPinRef.current = true
      isNearBottomRef.current = false
      if (prependFallbackTimerRef.current !== null) {
        window.clearTimeout(prependFallbackTimerRef.current)
      }
      prependFallbackTimerRef.current = window.setTimeout(() => {
        pendingPrependRef.current = null
        suppressAutoPinRef.current = false
        prependFallbackTimerRef.current = null
      }, 2000)
      prependFn()
    },
    [turnCount]
  )

  const handleMediaLoaded = useCallback(() => {
    if (isNearBottomRef.current && !suppressAutoPinRef.current) {
      pinBottomNow(false)
    }
  }, [pinBottomNow])

  return {
    scrollRef,
    composerRef,
    showScrollBottom,
    handleScroll,
    forcePinBottom,
    setComposerFocused,
    scrollToBottom: pinBottomNow,
    preserveScrollOnPrepend,
    handleMediaLoaded,
  }
}
