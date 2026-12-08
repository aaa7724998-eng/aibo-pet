import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import {
  decideAutoDiaryTarget,
  generatePetDiaryEntry,
  getDateKeyForTimestamp,
  updateDailyLogMap,
} from '../services/diaryService'
import { hapticLight } from '../services/nativeBridge'
import { loadAllChatTurnsAsync } from '../services/storage'
import type { PetAppState } from '../types/pet'

interface UseDiaryParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  hydratedFromIdb: boolean
  showToast: (text: string) => void
}

/**
 * Manages automatic daily diary habit (morning catch-up / bedtime / late-evening),
 * manual diary creation, read status, and sticky-note user replies.
 */
export function useDiary({ stateRef, setState, hydratedFromIdb, showToast }: UseDiaryParams) {
  const [isWritingDiary, setIsWritingDiary] = useState(false)
  const autoDiaryLockRef = useRef(false)
  const writingDiaryLockRef = useRef(false)
  const writtenDateKeysRef = useRef<Set<string>>(new Set())

  const runAutoDiaryIfNeeded = useCallback(
    async (trigger: 'open' | 'bedtime' | 'evening') => {
      if (autoDiaryLockRef.current) return
      autoDiaryLockRef.current = true
      try {
        const storedTurns = await loadAllChatTurnsAsync()
        const snap = stateRef.current
        const fullSnap =
          storedTurns.length > snap.turns.length ? { ...snap, turns: storedTurns } : snap
        const decision = decideAutoDiaryTarget(fullSnap, trigger)
        if (!decision || writtenDateKeysRef.current.has(decision.targetDateKey)) return

        const entry = await generatePetDiaryEntry(fullSnap, {
          targetDateKey: decision.targetDateKey,
          origin: 'auto',
          isYesterdayRecap: decision.isYesterdayRecap,
        })
        writtenDateKeysRef.current.add(decision.targetDateKey)
        setState((prev) => {
          const alreadyExists = prev.diary.some(
            (d) => (d.dateKey ?? getDateKeyForTimestamp(d.createdAt)) === decision.targetDateKey
          )
          if (alreadyExists) return prev
          return { ...prev, diary: [entry, ...prev.diary].slice(0, 30) }
        })
      } finally {
        autoDiaryLockRef.current = false
      }
    },
    [setState, stateRef]
  )

  // Record today's open footprint + run quiet morning catch-up / late-evening auto-diary
  useEffect(() => {
    if (!hydratedFromIdb) return
    const markTodayOpened = () => {
      const todayKey = getDateKeyForTimestamp(Date.now())
      setState((prev) => {
        if (prev.dailyLogs[todayKey]?.openedAt) return prev
        return {
          ...prev,
          dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
            ...cur,
            openedAt: cur.openedAt ?? Date.now(),
          })),
        }
      })
    }
    markTodayOpened()

    const checkAuto = () => {
      void runAutoDiaryIfNeeded('open').then(() => runAutoDiaryIfNeeded('evening'))
    }
    const timer = window.setTimeout(checkAuto, 2400)
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        markTodayOpened()
        checkAuto()
      }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVis)
    }
  }, [hydratedFromIdb, runAutoDiaryIfNeeded, setState])

  const handleWriteDiary = useCallback(async () => {
    if (writingDiaryLockRef.current) return
    writingDiaryLockRef.current = true
    setIsWritingDiary(true)
    try {
      const storedTurns = await loadAllChatTurnsAsync()
      const snap = stateRef.current
      const fullSnap =
        storedTurns.length > snap.turns.length ? { ...snap, turns: storedTurns } : snap
      const entry = await generatePetDiaryEntry(fullSnap, { origin: 'manual' })
      if (entry.dateKey) writtenDateKeysRef.current.add(entry.dateKey)
      setState((prev) => ({ ...prev, diary: [entry, ...prev.diary].slice(0, 30) }))
      showToast(`📓 ${stateRef.current.pet.name} 寫完今天這一頁了`)
    } finally {
      writingDiaryLockRef.current = false
      setIsWritingDiary(false)
    }
  }, [setState, showToast, stateRef])

  const handleDeleteDiary = useCallback(
    (id: string) => {
      setState((prev) => ({ ...prev, diary: prev.diary.filter((d) => d.id !== id) }))
    },
    [setState]
  )

  const handleMarkDiariesRead = useCallback(() => {
    setState((prev) => {
      if (!prev.diary.some((d) => d.read === false)) return prev
      return {
        ...prev,
        diary: prev.diary.map((d) => (d.read === false ? { ...d, read: true } : d)),
      }
    })
  }, [setState])

  const handleReplyDiary = useCallback(
    (id: string, reply: string) => {
      const clean = reply.trim().slice(0, 60)
      if (!clean) return
      void hapticLight()
      setState((prev) => ({
        ...prev,
        diary: prev.diary.map((d) => (d.id === id ? { ...d, userReply: clean, read: true } : d)),
        pet: {
          ...prev.pet,
          activeExpression: '3clever',
        },
      }))
      showToast('📝 已貼上回信小紙條，她下次翻手帳時會看到喔')
    },
    [setState, showToast]
  )

  return {
    isWritingDiary,
    runAutoDiaryIfNeeded,
    handleWriteDiary,
    handleDeleteDiary,
    handleMarkDiariesRead,
    handleReplyDiary,
  }
}
