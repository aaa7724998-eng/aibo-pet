import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { getBondStage } from '../services/bondStages'
import {
  getPomodoroPetReaction,
  playSoftBellChime,
  recordPomodoroComplete,
} from '../services/companionCare'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { hapticSuccess } from '../services/nativeBridge'
import type { PetAppState } from '../types/pet'

interface UsePomodoroCareParams {
  initialFocusPresetMin: number
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  showWhisper: (text: string) => void
  showToast: (text: string) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
}

export function usePomodoroCare({
  initialFocusPresetMin,
  stateRef,
  setState,
  showWhisper,
  showToast,
  triggerLevelUpCelebration,
}: UsePomodoroCareParams) {
  const [pomoRunning, setPomoRunning] = useState(false)
  const [pomoPhase, setPomoPhase] = useState<'focus' | 'break'>('focus')
  const [pomoTaskLabel, setPomoTaskLabel] = useState('')
  const [pomoSecondsLeft, setPomoSecondsLeft] = useState(() => initialFocusPresetMin * 60)
  const pomoEndAtRef = useRef<number>(0)

  useEffect(() => {
    if (!pomoRunning) return
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((pomoEndAtRef.current - Date.now()) / 1000))
      if (remaining > 0) {
        setPomoSecondsLeft(remaining)
        return
      }
      setPomoRunning(false)
      playSoftBellChime()
      void hapticSuccess()
      const snap = stateRef.current
      if (pomoPhase === 'focus') {
        const mins = snap.pomodoro.focusPresetMin
        const breakMin = snap.pomodoro.breakPresetMin ?? 5
        const reaction = getPomodoroPetReaction(snap.pet.bond, 'finish', mins)
        showWhisper(reaction.text)
        showToast(`🍅 完成 ${mins} 分鐘專注！接下來可以休息 ${breakMin} 分鐘`)
        setState((prev) => {
          const beforeStage = getBondStage(prev.pet.bond)
          const nextBond = prev.pet.bond + 2
          const afterStage = getBondStage(nextBond)
          const leveledUp = afterStage.level > beforeStage.level
          if (leveledUp) triggerLevelUpCelebration(prev.pet.name, afterStage.title)
          const todayKey = getDateKeyForTimestamp(Date.now())
          return {
            ...prev,
            pomodoro: recordPomodoroComplete(prev.pomodoro, mins, pomoTaskLabel || '專注時光'),
            pet: {
              ...prev.pet,
              bond: nextBond,
              activeExpression: reaction.expression,
              pendingTouchHint: `對方剛完成 ${mins} 分鐘專注`,
              lastInteractionAt: Date.now(),
            },
            dailyLogs: leveledUp
              ? updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
                  ...cur,
                  stageUpTo: afterStage.level as 2 | 3 | 4,
                }))
              : prev.dailyLogs,
          }
        })
        setPomoPhase('break')
        setPomoSecondsLeft(breakMin * 60)
      } else {
        const focusMin = snap.pomodoro.focusPresetMin
        showWhisper('短休息結束囉，準備好再開始下一段專注吧！')
        showToast('☕ 短休息完成，回到專注模式')
        setPomoPhase('focus')
        setPomoSecondsLeft(focusMin * 60)
      }
    }

    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [pomoPhase, pomoRunning, pomoTaskLabel, setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration])

  const syncPomoPreset = useCallback((focusPresetMin: number) => {
    setPomoRunning(false)
    setPomoPhase('focus')
    pomoEndAtRef.current = 0
    setPomoSecondsLeft(focusPresetMin * 60)
  }, [])

  const handleStartPausePomo = useCallback(() => {
    if (pomoRunning) {
      const remaining = Math.max(1, Math.ceil((pomoEndAtRef.current - Date.now()) / 1000))
      setPomoSecondsLeft(remaining)
      setPomoRunning(false)
      return
    }
    const snap = stateRef.current
    const fallbackSecs =
      (pomoPhase === 'focus' ? snap.pomodoro.focusPresetMin : (snap.pomodoro.breakPresetMin ?? 5)) *
      60
    const secs = pomoSecondsLeft > 0 ? pomoSecondsLeft : fallbackSecs
    pomoEndAtRef.current = Date.now() + secs * 1000
    setPomoRunning(true)
    const reaction = getPomodoroPetReaction(
      snap.pet.bond,
      pomoPhase === 'break' ? 'break' : 'start',
      Math.ceil(secs / 60)
    )
    showWhisper(reaction.text)
    setState((prev) => ({
      ...prev,
      pet: { ...prev.pet, activeExpression: reaction.expression },
    }))
  }, [pomoPhase, pomoRunning, pomoSecondsLeft, setState, showWhisper, stateRef])

  const handleResetPomo = useCallback(() => {
    setPomoRunning(false)
    pomoEndAtRef.current = 0
    const snap = stateRef.current
    const targetMin =
      pomoPhase === 'focus' ? snap.pomodoro.focusPresetMin : (snap.pomodoro.breakPresetMin ?? 5)
    setPomoSecondsLeft(targetMin * 60)
    setState((prev) => ({ ...prev, pet: { ...prev.pet, activeExpression: 'default' } }))
  }, [pomoPhase, setState, stateRef])

  const handleEarlyCompletePomo = useCallback(() => {
    if (!pomoRunning || pomoPhase !== 'focus') return
    const snap = stateRef.current
    const totalSec = snap.pomodoro.focusPresetMin * 60
    const elapsedMin = Math.max(1, Math.round((totalSec - pomoSecondsLeft) / 60))
    setPomoRunning(false)
    pomoEndAtRef.current = 0
    playSoftBellChime()
    void hapticSuccess()
    const reaction = getPomodoroPetReaction(snap.pet.bond, 'finish', elapsedMin)
    showWhisper(reaction.text)
    showToast(`🍅 提早完工！已記錄 ${elapsedMin} 分鐘專注`)
    const breakMin = snap.pomodoro.breakPresetMin ?? 5
    setState((prev) => {
      const beforeStage = getBondStage(prev.pet.bond)
      const nextBond = prev.pet.bond + 2
      const afterStage = getBondStage(nextBond)
      const leveledUp = afterStage.level > beforeStage.level
      if (leveledUp) triggerLevelUpCelebration(prev.pet.name, afterStage.title)
      const todayKey = getDateKeyForTimestamp(Date.now())
      return {
        ...prev,
        pomodoro: recordPomodoroComplete(prev.pomodoro, elapsedMin, pomoTaskLabel || '專注時光'),
        pet: {
          ...prev.pet,
          bond: nextBond,
          activeExpression: reaction.expression,
          pendingTouchHint: `對方剛完成 ${elapsedMin} 分鐘專注`,
          lastInteractionAt: Date.now(),
        },
        dailyLogs: leveledUp
          ? updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
              ...cur,
              stageUpTo: afterStage.level as 2 | 3 | 4,
            }))
          : prev.dailyLogs,
      }
    })
    setPomoPhase('break')
    setPomoSecondsLeft(breakMin * 60)
  }, [pomoPhase, pomoRunning, pomoSecondsLeft, pomoTaskLabel, setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration])

  const handleTogglePomoPhase = useCallback(
    (phase: 'focus' | 'break') => {
      setPomoRunning(false)
      pomoEndAtRef.current = 0
      setPomoPhase(phase)
      const snap = stateRef.current
      setPomoSecondsLeft(
        (phase === 'focus' ? snap.pomodoro.focusPresetMin : (snap.pomodoro.breakPresetMin ?? 5)) * 60
      )
    },
    [stateRef]
  )

  const handleSelectPomoMinutes = useCallback(
    (min: number) => {
      setState((prev) => ({ ...prev, pomodoro: { ...prev.pomodoro, focusPresetMin: min } }))
      if (pomoPhase === 'focus') setPomoSecondsLeft(min * 60)
    },
    [pomoPhase, setState]
  )

  const handleSelectBreakMinutes = useCallback(
    (min: number) => {
      setState((prev) => ({ ...prev, pomodoro: { ...prev.pomodoro, breakPresetMin: min } }))
      if (pomoPhase === 'break') setPomoSecondsLeft(min * 60)
    },
    [pomoPhase, setState]
  )

  const handleStartPomodoroQuick = useCallback(
    (minutes: number, taskLabel: string) => {
      const safeMin = Math.max(5, Math.min(60, Math.round(minutes)))
      const cleanLabel = taskLabel.trim().slice(0, 14) || '專注時光'
      setPomoPhase('focus')
      setPomoTaskLabel(cleanLabel)
      setPomoSecondsLeft(safeMin * 60)
      pomoEndAtRef.current = Date.now() + safeMin * 60 * 1000
      setPomoRunning(true)
      setState((prev) => ({
        ...prev,
        pomodoro: { ...prev.pomodoro, focusPresetMin: safeMin },
        pet: { ...prev.pet, activeExpression: '1desk' },
      }))
    },
    [setState]
  )

  return {
    pomoRunning,
    pomoPhase,
    pomoTaskLabel,
    setPomoTaskLabel,
    pomoSecondsLeft,
    syncPomoPreset,
    handleStartPausePomo,
    handleStartPomodoroQuick,
    handleResetPomo,
    handleEarlyCompletePomo,
    handleTogglePomoPhase,
    handleSelectPomoMinutes,
    handleSelectBreakMinutes,
  }
}
