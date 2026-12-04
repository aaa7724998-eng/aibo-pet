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
  recordPomodoroComplete,
} from '../services/companionCare'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import {
  getHealthConnectStatus,
  mergeSleepSessions,
  openHealthConnectApp,
  requestHealthConnectSleep,
  syncHealthConnectSleep,
  writeSleepToHealthConnect,
} from '../services/healthConnectBridge'
import { hapticSuccess } from '../services/nativeBridge'
import { petSleepAudio } from '../services/sleepAudio'
import {
  createSleepSession,
  formatSleepDuration,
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
  showWhisper: (text: string) => void
  showToast: (text: string) => void
  applyBondGain: (delta: number, extraPatch?: PetPatchInput) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
  onBedtimeAutoDiary: () => void
}

/**
 * Manages tactile interactions (petting, snacks), weather, hydration, Pomodoro timer,
 * Sleep Sanctuary & Health Connect sync, ambient sleep audio, and Gomoku mini-game callbacks.
 */
export function useSleepAndCare({
  initialFocusPresetMin,
  stateRef,
  setState,
  hydratedFromIdb,
  isNative,
  showWhisper,
  showToast,
  applyBondGain,
  triggerLevelUpCelebration,
  onBedtimeAutoDiary,
}: UseSleepAndCareParams) {
  const [isRefreshingWeather, setIsRefreshingWeather] = useState(false)
  const [isSyncingHealth, setIsSyncingHealth] = useState(false)
  const refreshWeatherLockRef = useRef(false)
  const syncHealthLockRef = useRef(false)

  const [pomoRunning, setPomoRunning] = useState(false)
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

  // Pomodoro wall-clock countdown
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
      const mins = snap.pomodoro.focusPresetMin
      const reaction = getPomodoroPetReaction(snap.pet.bond, 'finish', mins)
      showWhisper(reaction.text)
      showToast(`🍅 完成 ${mins} 分鐘專注！`)
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = prev.pet.bond + 2
        const afterStage = getBondStage(nextBond)
        const leveledUp = afterStage.level > beforeStage.level
        if (leveledUp) triggerLevelUpCelebration(prev.pet.name, afterStage.title)
        const todayKey = getDateKeyForTimestamp(Date.now())
        return {
          ...prev,
          pomodoro: recordPomodoroComplete(prev.pomodoro, mins),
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
      setPomoSecondsLeft(mins * 60)
    }

    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [pomoRunning, setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration])

  const syncPomoPreset = useCallback((focusPresetMin: number) => {
    setPomoRunning(false)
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
    (ml: number) => {
      const snap = stateRef.current
      const { next, hitGoalNow } = addWaterIntake(snap.hydration, ml)
      const reaction = getWaterPetReaction(snap.pet.bond, hitGoalNow)
      if (hitGoalNow) void hapticSuccess()
      showWhisper(reaction.text)
      showToast(hitGoalNow ? `💧 今日喝水達標（${next.todayMl} ml）！` : `💧 已喝水 +${ml} ml`)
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

  const handleStartPausePomo = useCallback(() => {
    if (pomoRunning) {
      const remaining = Math.max(1, Math.ceil((pomoEndAtRef.current - Date.now()) / 1000))
      setPomoSecondsLeft(remaining)
      setPomoRunning(false)
      return
    }
    const snap = stateRef.current
    const secs = pomoSecondsLeft > 0 ? pomoSecondsLeft : snap.pomodoro.focusPresetMin * 60
    pomoEndAtRef.current = Date.now() + secs * 1000
    setPomoRunning(true)
    const reaction = getPomodoroPetReaction(snap.pet.bond, 'start', Math.ceil(secs / 60))
    showWhisper(reaction.text)
    setState((prev) => ({
      ...prev,
      pet: { ...prev.pet, activeExpression: reaction.expression },
    }))
  }, [pomoRunning, pomoSecondsLeft, setState, showWhisper, stateRef])

  const handleResetPomo = useCallback(() => {
    setPomoRunning(false)
    pomoEndAtRef.current = 0
    setPomoSecondsLeft(stateRef.current.pomodoro.focusPresetMin * 60)
    setState((prev) => ({ ...prev, pet: { ...prev.pet, activeExpression: 'default' } }))
  }, [setState, stateRef])

  const handleSelectPomoMinutes = useCallback(
    (min: number) => {
      setState((prev) => ({ ...prev, pomodoro: { ...prev.pomodoro, focusPresetMin: min } }))
      setPomoSecondsLeft(min * 60)
    },
    [setState]
  )

  const handleStartSleep = useCallback(() => {
    setState((prev) => ({
      ...prev,
      sleep: { ...prev.sleep, isSleeping: true, sleepStartedAt: Date.now() },
      pet: { ...prev.pet, activeExpression: '1desk' },
    }))
    window.setTimeout(() => {
      onBedtimeAutoDiary()
    }, 1600)
  }, [onBedtimeAutoDiary, setState])

  const handleWakeUp = useCallback(() => {
    petSleepAudio.stop()
    setActiveSound('off')

    const snap = stateRef.current
    const startedAt = snap.sleep.sleepStartedAt
    const now = Date.now()

    if (!startedAt) {
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, isSleeping: false, sleepStartedAt: null },
      }))
      return
    }

    const durationMin = Math.round((now - startedAt) / 60_000)
    if (durationMin < MIN_MEANINGFUL_SLEEP_MIN) {
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, isSleeping: false, sleepStartedAt: null },
        pet: { ...prev.pet, activeExpression: 'default' },
      }))
      showWhisper('這麼快就起來啦？有需要隨時再叫我陪你睡。')
      showToast('未滿 15 分鐘，未計入長期睡眠紀錄')
      return
    }

    const session = createSleepSession({
      startTimeMs: startedAt,
      endTimeMs: now,
      source: 'companion',
    })
    const reaction = getWakeupPetReaction(snap.pet.bond, session)
    void hapticSuccess()
    showWhisper(reaction.text)
    showToast(`☀️ 早安！本次睡眠 ${formatSleepDuration(session.durationMin)}（${session.score} 分）`)

    if (isNative) {
      void writeSleepToHealthConnect(startedAt, now, `與 ${snap.pet.name} 一起入睡`).then((ok) => {
        if (ok) {
          showToast(`🩺 已同步寫入 Android 健康連線（${formatSleepDuration(session.durationMin)}）`)
        } else {
          showToast('💡 尚未開啟健康連線寫入權限，可到「陪睡」分頁點同步授權')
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
  }, [isNative, setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration])

  const handleSyncHealthSleep = useCallback(async () => {
    if (syncHealthLockRef.current) return
    syncHealthLockRef.current = true
    setIsSyncingHealth(true)
    try {
      const status = await getHealthConnectStatus()
      if (!status.available) {
        showToast('此裝置尚未安裝或啟用 Android 健康連線')
        await openHealthConnectApp()
        return
      }
      if (!status.granted) {
        const perm = await requestHealthConnectSleep()
        if (!perm.granted) {
          showToast('尚未勾選睡眠讀取權限')
          return
        }
      }
      const sessions = await syncHealthConnectSleep(7)
      if (sessions.length === 0) {
        showToast('最近 7 天在健康連線裡還沒有睡眠紀錄')
        return
      }
      setState((prev) => ({
        ...prev,
        sleep: {
          ...prev.sleep,
          sessions: mergeSleepSessions(prev.sleep.sessions, sessions),
        },
      }))
      showToast(`✅ 已同步 ${sessions.length} 筆健康睡眠紀錄`)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '同步健康睡眠失敗')
    } finally {
      syncHealthLockRef.current = false
      setIsSyncingHealth(false)
    }
  }, [setState, showToast])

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
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          gomokuPlayed: cur.gomokuPlayed + 1,
          gomokuUserWins: cur.gomokuUserWins + (winner === 'user' ? 1 : 0),
          gomokuPetWins: cur.gomokuPetWins + (winner === 'aibo' ? 1 : 0),
        })),
      }))
      showToast('♟️ 五子棋完局，熟度 +2')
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
    async (city: string) => {
      if (refreshWeatherLockRef.current) return
      refreshWeatherLockRef.current = true
      setIsRefreshingWeather(true)
      try {
        const snap = await fetchLiveWeather({ manualCity: city, preferGps: false })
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
    pomoRunning,
    pomoSecondsLeft,
    activeSound,
    soundVolume,
    syncPomoPreset,
    handlePetTap,
    handleGiveSnack,
    handleLogWater,
    handleStartPausePomo,
    handleResetPomo,
    handleSelectPomoMinutes,
    handleStartSleep,
    handleWakeUp,
    handleSyncHealthSleep,
    handleAddManualSleep,
    handleDeleteSleepSession,
    handleGomokuReact,
    handleGomokuComplete,
    handleRefreshWeatherGps,
    handleSelectCity,
    handleChangeAccessoryMode,
    handleChangeSound,
    handleChangeSoundVolume,
  }
}
