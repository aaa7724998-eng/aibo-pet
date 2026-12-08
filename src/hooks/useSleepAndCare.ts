import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { SNACKS } from '../config/models'
import { getBondStage, getSnackReaction, pickPetReaction } from '../services/bondStages'
import {
  addWaterIntake,
  getPomodoroPetReaction,
  getWaterPetReaction,
  playSoftBellChime,
  playWaterDropSfx,
  recordPomodoroComplete,
  undoLastWaterIntake,
  updateWaterGoal,
} from '../services/companionCare'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import {
  getHealthConnectStatus,
  type HealthConnectStatus,
  mergeSleepSessions,
  openHealthConnectApp,
  requestHealthConnectSleep,
  syncHealthConnectSleep,
  writeSleepToHealthConnect,
} from '../services/healthConnectBridge'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import { estimateSleepStagesFromEpochs } from '../services/sleepActigraphy'
import { petSleepAudio } from '../services/sleepAudio'
import { startSleepSensorTracking, stopSleepSensorTracking } from '../services/sleepSensorBridge'
import {
  createSleepSession,
  formatSleepDuration,
  formatStageCompact,
  getWakeupPetReaction,
  MIN_MEANINGFUL_SLEEP_MIN,
} from '../services/sleepService'
import { fetchLiveWeather } from '../services/weatherService'
import type { ExpressionId, PetAppState, SnackId, SoundscapeId, WeatherState } from '../types/pet'
import type { PetPatchInput } from './usePetStore'

interface UseSleepAndCareParams {
  initialFocusPresetMin: number
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  hydratedFromIdb: boolean
  isNative: boolean
  companionOpen: boolean
  showWhisper: (text: string) => void
  showToast: (text: string) => void
  applyBondGain: (delta: number, extraPatch?: PetPatchInput) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
  onBedtimeAutoDiary: () => void
  onSleepConsolidate?: () => void
}

/**
 * Manages tactile interactions (petting, snacks), weather, hydration, Pomodoro timer,
 * Sleep Sanctuary & Health Connect (4-stage Deep/REM/Light/Awake) sync, ambient audio,
 * and Gomoku + Western Chess mini-game callbacks.
 */
export function useSleepAndCare({
  initialFocusPresetMin,
  stateRef,
  setState,
  hydratedFromIdb,
  isNative,
  companionOpen,
  showWhisper,
  showToast,
  applyBondGain,
  triggerLevelUpCelebration,
  onBedtimeAutoDiary,
  onSleepConsolidate,
}: UseSleepAndCareParams) {
  const [isRefreshingWeather, setIsRefreshingWeather] = useState(false)
  const [isSyncingHealth, setIsSyncingHealth] = useState(false)
  const [hcStatus, setHcStatus] = useState<HealthConnectStatus | null>(null)
  const refreshWeatherLockRef = useRef(false)
  const syncHealthLockRef = useRef(false)

  const [pomoRunning, setPomoRunning] = useState(false)
  const [pomoPhase, setPomoPhase] = useState<'focus' | 'break'>('focus')
  const [pomoTaskLabel, setPomoTaskLabel] = useState('')
  const [pomoSecondsLeft, setPomoSecondsLeft] = useState(() => initialFocusPresetMin * 60)
  const pomoEndAtRef = useRef<number>(0)

  const [activeSound, setActiveSound] = useState<SoundscapeId>('off')
  const [soundVolume, setSoundVolume] = useState(0.35)
  const soundVolumeRef = useRef(0.35)
  const petSeedRef = useRef(0)

  useEffect(() => {
    return () => {
      petSleepAudio.stop()
    }
  }, [])

  // Refresh Android Health Connect permission status whenever CompanionDrawer opens
  useEffect(() => {
    if (!companionOpen || !isNative) return
    let cancelled = false
    void getHealthConnectStatus().then((status) => {
      if (!cancelled) setHcStatus(status)
    })
    return () => {
      cancelled = true
    }
  }, [companionOpen, isNative])

  // Auto-refresh weather once on mount if stale (> 45 min)
  useEffect(() => {
    if (!hydratedFromIdb) return
    const cur = stateRef.current.weather.current
    if (cur && Date.now() - cur.updatedAt < 45 * 60_000) return
    const timer = window.setTimeout(() => {
      void fetchLiveWeather({
        manualCity: stateRef.current.weather.manualCity || undefined,
        preferGps: !stateRef.current.weather.manualCity,
      })
        .then((snap) => {
          const todayKey = getDateKeyForTimestamp(Date.now())
          setState((prev) => ({
            ...prev,
            weather: { ...prev.weather, current: snap },
            dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (d) => ({
              ...d,
              weatherSummary: `${snap.conditionLabel} ${Math.round(snap.temperatureC)}°C`,
            })),
          }))
        })
        .catch(() => {
          // silent offline fail
        })
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [hydratedFromIdb, setState, stateRef])

  // Pomodoro wall-clock countdown (focus + break phases)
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

  const handlePetTap = useCallback(() => {
    const snap = stateRef.current
    const reaction = pickPetReaction(snap.pet.bond, petSeedRef.current++)
    showWhisper(reaction.text)
    applyBondGain(1, (prevPet) => ({
      totalPets: prevPet.totalPets + 1,
      activeExpression: reaction.expression,
      pendingTouchHint: '對方剛剛輕輕摸了你的頭',
    }))
    const todayKey = getDateKeyForTimestamp(Date.now())
    setState((prev) => ({
      ...prev,
      dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
        ...cur,
        petsToday: cur.petsToday + 1,
      })),
    }))
  }, [applyBondGain, setState, showWhisper, stateRef])

  const handleGiveSnack = useCallback(
    (snackId: SnackId) => {
      const snap = stateRef.current
      const snack = SNACKS.find((s) => s.id === snackId)
      if (!snack) return
      const reaction = getSnackReaction(snap.pet.bond, snackId)
      showWhisper(reaction.text)
      applyBondGain(snack.bondGain, (prevPet) => ({
        totalSnacks: prevPet.totalSnacks + 1,
        activeExpression: reaction.expression,
        pendingTouchHint: `對方剛剛拿了「${snack.label}」給你吃`,
      }))
      const todayKey = getDateKeyForTimestamp(Date.now())
      setState((prev) => ({
        ...prev,
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          snacksToday: [...cur.snacksToday, snackId].slice(-12),
        })),
      }))
    },
    [applyBondGain, setState, showWhisper, stateRef]
  )

  const handleLogWater = useCallback(
    (ml: number, label = '一杯水') => {
      const snap = stateRef.current
      const { next, hitGoalNow } = addWaterIntake(snap.hydration, ml, label)
      const reaction = getWaterPetReaction(snap.pet.bond, hitGoalNow)
      playWaterDropSfx()
      if (hitGoalNow) void hapticSuccess()
      else void hapticLight()
      showWhisper(reaction.text)
      showToast(hitGoalNow ? `💧 今日喝水達標（${next.todayMl} ml）！` : `💧 ${label} +${ml} ml`)
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = prev.pet.bond + (hitGoalNow ? 2 : 1)
        const afterStage = getBondStage(nextBond)
        const leveledUp = afterStage.level > beforeStage.level
        if (leveledUp) triggerLevelUpCelebration(prev.pet.name, afterStage.title)
        const todayKey = getDateKeyForTimestamp(Date.now())
        return {
          ...prev,
          hydration: next,
          pet: {
            ...prev.pet,
            bond: nextBond,
            activeExpression: reaction.expression,
            pendingTouchHint: hitGoalNow ? '對方今天喝水達標了' : '對方剛喝了一杯水',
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
    },
    [setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration]
  )

  const handleUndoWater = useCallback(() => {
    void hapticLight()
    setState((prev) => ({ ...prev, hydration: undoLastWaterIntake(prev.hydration) }))
    showToast('↩ 已撤回上一杯飲水紀錄')
  }, [setState, showToast])

  const handleChangeWaterGoal = useCallback(
    (goalMl: number) => {
      setState((prev) => ({ ...prev, hydration: updateWaterGoal(prev.hydration, goalMl) }))
      showToast(`💧 每日飲水目標已設為 ${goalMl} ml`)
    },
    [setState, showToast]
  )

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

  const handleStartSleep = useCallback(() => {
    void startSleepSensorTracking()
    setState((prev) => ({
      ...prev,
      sleep: { ...prev.sleep, isSleeping: true, sleepStartedAt: Date.now() },
      pet: { ...prev.pet, activeExpression: '1desk' },
    }))
    window.setTimeout(() => {
      onBedtimeAutoDiary()
      onSleepConsolidate?.()
    }, 1600)
  }, [onBedtimeAutoDiary, onSleepConsolidate, setState])

  const handleWakeUp = useCallback(() => {
    petSleepAudio.stop()
    setActiveSound('off')

    const snap = stateRef.current
    const startedAt = snap.sleep.sleepStartedAt
    const now = Date.now()

    if (!startedAt) {
      void stopSleepSensorTracking()
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, isSleeping: false, sleepStartedAt: null },
      }))
      return
    }

    const durationMin = Math.round((now - startedAt) / 60_000)
    if (durationMin < MIN_MEANINGFUL_SLEEP_MIN) {
      void stopSleepSensorTracking()
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, isSleeping: false, sleepStartedAt: null },
        pet: { ...prev.pet, activeExpression: 'default' },
      }))
      showWhisper('這麼快就起來啦？有需要隨時再叫我陪你睡。')
      showToast('未滿 15 分鐘，未計入長期睡眠紀錄')
      return
    }

    void stopSleepSensorTracking().then(({ epochs }) => {
      const est = estimateSleepStagesFromEpochs({
        epochs,
        startTimeMs: startedAt,
        endTimeMs: now,
      })

      const hasEstStages = est.sensorQuality === 'good'
      const session = createSleepSession({
        startTimeMs: startedAt,
        endTimeMs: now,
        source: 'companion',
        sourceLabel: est.sourceLabel,
        ...(hasEstStages
          ? {
              deepMin: est.deepMin,
              remMin: est.remMin,
              lightMin: est.lightMin,
              awakeMin: est.awakeMin,
            }
          : {}),
      })
      const reaction = getWakeupPetReaction(snap.pet.bond, session)
      void hapticSuccess()
      showWhisper(reaction.text)
      if (hasEstStages) {
        showToast(
          `☀️ 早安！本次 ${formatSleepDuration(session.durationMin)}（深眠 ${formatStageCompact(est.deepMin)} · REM ${formatStageCompact(est.remMin)}）`
        )
      } else if (est.sensorQuality === 'low_signal') {
        showToast(
          `☀️ 早安！本次 ${formatSleepDuration(session.durationMin)}（放床墊角邊即可估算深淺眠）`
        )
      } else {
        showToast(`☀️ 早安！本次睡眠 ${formatSleepDuration(session.durationMin)}（${session.score} 分）`)
      }

      if (isNative) {
        void writeSleepToHealthConnect(startedAt, now, `與 ${snap.pet.name} 一起入睡`).then((ok) => {
          if (ok) {
            showToast(`🩺 已同步寫入 Android 健康連線（${formatSleepDuration(session.durationMin)}）`)
          }
        })
      }

      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = prev.pet.bond + 2
        const afterStage = getBondStage(nextBond)
        const leveledUp = afterStage.level > beforeStage.level
        if (leveledUp) triggerLevelUpCelebration(prev.pet.name, afterStage.title)
        const todayKey = getDateKeyForTimestamp(now)
        return {
          ...prev,
          sleep: {
            isSleeping: false,
            sleepStartedAt: null,
            sessions: [session, ...prev.sleep.sessions].slice(0, 30),
          },
          pet: {
            ...prev.pet,
            bond: nextBond,
            activeExpression: reaction.expression,
            pendingTouchHint: `對方剛睡了 ${formatSleepDuration(session.durationMin)} 醒來`,
            lastInteractionAt: now,
          },
          dailyLogs: leveledUp
            ? updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
                ...cur,
                stageUpTo: afterStage.level as 2 | 3 | 4,
              }))
            : prev.dailyLogs,
        }
      })
    })
  }, [isNative, setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration])

  const handleSyncHealthSleep = useCallback(async () => {
    if (syncHealthLockRef.current) return
    syncHealthLockRef.current = true
    setIsSyncingHealth(true)
    try {
      const status = await getHealthConnectStatus()
      setHcStatus(status)
      if (!status.available) {
        showToast('此裝置尚未安裝或啟用 Android 健康連線')
        await openHealthConnectApp()
        return
      }
      if (!status.granted) {
        const perm = await requestHealthConnectSleep()
        setHcStatus(await getHealthConnectStatus())
        if (!perm.granted) {
          showToast('尚未勾選睡眠讀取權限')
          return
        }
      }
      const sessions = await syncHealthConnectSleep(7)
      setHcStatus(await getHealthConnectStatus())
      if (sessions.length === 0) {
        showToast('最近 7 天在健康連線裡還沒有睡眠紀錄')
        return
      }
      const stagedCount = sessions.filter((s) => (s.deepMin ?? 0) + (s.remMin ?? 0) > 0).length
      setState((prev) => ({
        ...prev,
        sleep: {
          ...prev.sleep,
          sessions: mergeSleepSessions(prev.sleep.sessions, sessions),
        },
      }))
      showToast(
        stagedCount > 0
          ? `✅ 已同步 ${sessions.length} 筆睡眠（含 ${stagedCount} 筆深眠／REM 階段）`
          : `✅ 已同步 ${sessions.length} 筆健康睡眠紀錄`
      )
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同步健康睡眠失敗')
    } finally {
      syncHealthLockRef.current = false
      setIsSyncingHealth(false)
    }
  }, [setState, showToast])

  const handleOpenHealthSettings = useCallback(() => {
    void openHealthConnectApp()
  }, [])

  const handleAddManualSleep = useCallback(
    (hours: number, bedHour: number) => {
      const now = new Date()
      const start = new Date(now)
      if (bedHour >= 18) start.setDate(start.getDate() - 1)
      start.setHours(bedHour, 0, 0, 0)
      const startMs = start.getTime()
      const endMs = startMs + Math.round(hours * 60) * 60_000
      const session = createSleepSession({ startTimeMs: startMs, endTimeMs: endMs, source: 'manual' })
      const reaction = getWakeupPetReaction(stateRef.current.pet.bond, session)
      showWhisper(reaction.text)
      showToast(`🌙 已記下昨晚睡眠 ${formatSleepDuration(session.durationMin)}（${session.score} 分）`)
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, sessions: [session, ...prev.sleep.sessions].slice(0, 30) },
        pet: { ...prev.pet, activeExpression: reaction.expression },
      }))
    },
    [setState, showToast, showWhisper, stateRef]
  )

  const handleDeleteSleepSession = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, sessions: prev.sleep.sessions.filter((s) => s.id !== id) },
      }))
    },
    [setState]
  )

  const handleGomokuReact = useCallback(
    (banter: string, expression: ExpressionId) => {
      showWhisper(banter)
      setState((prev) => ({ ...prev, pet: { ...prev.pet, activeExpression: expression } }))
    },
    [setState, showWhisper]
  )

  const handleGomokuComplete = useCallback(
    (winner: 'user' | 'aibo' | 'draw') => {
      void hapticSuccess()
      const note =
        winner === 'user'
          ? '對方剛跟你下完一局五子棋，對方贏了'
          : winner === 'aibo'
            ? '對方剛跟你下完一局五子棋，你贏了'
            : '對方剛跟你下完一局五子棋，兩個人平手'
      applyBondGain(2, { pendingTouchHint: note })
      const todayKey = getDateKeyForTimestamp(Date.now())
      setState((prev) => ({
        ...prev,
        gomokuStats: {
          userWins: prev.gomokuStats.userWins + (winner === 'user' ? 1 : 0),
          aiboWins: prev.gomokuStats.aiboWins + (winner === 'aibo' ? 1 : 0),
          draws: prev.gomokuStats.draws + (winner === 'draw' ? 1 : 0),
        },
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          gomokuPlayed: cur.gomokuPlayed + 1,
          gomokuUserWins: cur.gomokuUserWins + (winner === 'user' ? 1 : 0),
          gomokuPetWins: cur.gomokuPetWins + (winner === 'aibo' ? 1 : 0),
        })),
      }))
      showToast('♟️ 五子棋完局，謝謝你陪我下棋')
    },
    [applyBondGain, setState, showToast]
  )

  const handleChessComplete = useCallback(
    (winner: 'user' | 'aibo' | 'draw') => {
      void hapticSuccess()
      const note =
        winner === 'user'
          ? '對方剛跟你下完一局西洋棋，對方贏了'
          : winner === 'aibo'
            ? '對方剛跟你下完一局西洋棋，你贏了'
            : '對方剛跟你下完一局西洋棋，兩個人和局'
      applyBondGain(2, { pendingTouchHint: note })
      setState((prev) => ({
        ...prev,
        chessStats: {
          userWins: prev.chessStats.userWins + (winner === 'user' ? 1 : 0),
          aiboWins: prev.chessStats.aiboWins + (winner === 'aibo' ? 1 : 0),
          draws: prev.chessStats.draws + (winner === 'draw' ? 1 : 0),
        },
      }))
      showToast('♚ 西洋棋完局，謝謝你陪我下棋')
    },
    [applyBondGain, setState, showToast]
  )

  const handleRefreshWeatherGps = useCallback(async () => {
    if (refreshWeatherLockRef.current) return
    refreshWeatherLockRef.current = true
    setIsRefreshingWeather(true)
    try {
      const snap = await fetchLiveWeather({ preferGps: true })
      setState((prev) => ({
        ...prev,
        weather: { ...prev.weather, manualCity: '', current: snap },
      }))
      showToast(`${snap.emoji} ${snap.city}：${Math.round(snap.temperatureC)}°C ${snap.conditionLabel}`)
    } catch {
      showToast('暫時抓不到天氣，可以改選手動城市')
    } finally {
      refreshWeatherLockRef.current = false
      setIsRefreshingWeather(false)
    }
  }, [setState, showToast])

  const handleSelectCity = useCallback(
    async (city: string, coords?: { lat: number; lon: number }) => {
      if (refreshWeatherLockRef.current) return
      refreshWeatherLockRef.current = true
      setIsRefreshingWeather(true)
      try {
        const snap = await fetchLiveWeather({
          manualCity: city,
          coords: coords ? { lat: coords.lat, lon: coords.lon, label: city } : undefined,
          preferGps: false,
        })
        setState((prev) => ({
          ...prev,
          weather: { ...prev.weather, manualCity: snap.city, current: snap },
        }))
        showToast(`${snap.emoji} 已切換至 ${snap.city}（${Math.round(snap.temperatureC)}°C）`)
      } catch {
        showToast('查詢城市天氣失敗')
      } finally {
        refreshWeatherLockRef.current = false
        setIsRefreshingWeather(false)
      }
    },
    [setState, showToast]
  )

  const handleChangeAccessoryMode = useCallback(
    (accessoryMode: WeatherState['accessoryMode']) => {
      setState((prev) => ({ ...prev, weather: { ...prev.weather, accessoryMode } }))
    },
    [setState]
  )

  const handleChangeSound = useCallback((id: SoundscapeId) => {
    setActiveSound(id)
    petSleepAudio.play(id, soundVolumeRef.current)
  }, [])

  const handleChangeSoundVolume = useCallback((vol: number) => {
    soundVolumeRef.current = vol
    setSoundVolume(vol)
    petSleepAudio.setVolume(vol)
  }, [])

  return {
    isRefreshingWeather,
    isSyncingHealth,
    hcStatus,
    pomoRunning,
    pomoPhase,
    pomoTaskLabel,
    setPomoTaskLabel,
    pomoSecondsLeft,
    activeSound,
    soundVolume,
    syncPomoPreset,
    handlePetTap,
    handleGiveSnack,
    handleLogWater,
    handleUndoWater,
    handleChangeWaterGoal,
    handleStartPausePomo,
    handleStartPomodoroQuick,
    handleResetPomo,
    handleEarlyCompletePomo,
    handleTogglePomoPhase,
    handleSelectPomoMinutes,
    handleSelectBreakMinutes,
    handleStartSleep,
    handleWakeUp,
    handleSyncHealthSleep,
    handleOpenHealthSettings,
    handleAddManualSleep,
    handleDeleteSleepSession,
    handleGomokuReact,
    handleGomokuComplete,
    handleChessComplete,
    handleRefreshWeatherGps,
    handleSelectCity,
    handleChangeAccessoryMode,
    handleChangeSound,
    handleChangeSoundVolume,
  }
}
