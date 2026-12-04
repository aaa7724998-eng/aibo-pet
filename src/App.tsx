import { BookHeart, Download, Settings, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChatRoom, type SheetSnap } from './components/ChatRoom'
import { CompanionDrawer, type CareTab } from './components/CompanionDrawer'
import { NotebookDrawer, type NotebookTab } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { SettingsModal } from './components/SettingsModal'
import { SleepSanctuary } from './components/SleepSanctuary'
import { GEMINI_BASE_URL, getActiveModelId, hasConfiguredKey, SNACKS } from './config/models'
import { generatePetReply } from './services/aiClient'
import {
  cancelTripReturnNotification,
  consumePendingOverlayInteractions,
  exportBackupNativeOrWeb,
  exportPostcardImageNativeOrWeb,
  scheduleTripReturnNotification,
  syncNativePetConfig,
} from './services/backgroundBridge'
import { getBondStage, getSnackReaction, pickPetReaction } from './services/bondStages'
import {
  addWaterIntake,
  getPomodoroPetReaction,
  getWaterPetReaction,
  playSoftBellChime,
  recordPomodoroComplete,
} from './services/companionCare'
import {
  decideAutoDiaryTarget,
  generatePetDiaryEntry,
  getDateKeyForTimestamp,
  updateDailyLogMap,
} from './services/diaryService'
import {
  getHealthConnectStatus,
  mergeSleepSessions,
  openHealthConnectApp,
  requestHealthConnectSleep,
  syncHealthConnectSleep,
  writeSleepToHealthConnect,
} from './services/healthConnectBridge'
import { selectMemoriesForTurn } from './services/hippocampus'
import { isDuplicateMemory, observeTurnInBackground } from './services/memoryObserver'
import {
  hapticLight,
  hapticSuccess,
  isNativeAndroid,
  scheduleDailyPetNotifications,
  syncNativeStatusBar,
} from './services/nativeBridge'
import {
  fetchCurrentCoords,
  fetchNearbyRealPois,
  formatDistanceLabel,
  pickRealPoiForTrip,
} from './services/gpsRoamingService'
import {
  buildActiveTrip,
  buildRealGpsTrip,
  completeSoloTrip,
  createPhotoOutingPostcard,
} from './services/outingService'
import { extractLikedVoicePairs } from './services/promptBuilder'
import { inferExpressionFromReply } from './services/replyParser'
import { runSearchSidecar, shouldRunSearchSidecar } from './services/searchSidecar'
import { petSleepAudio } from './services/sleepAudio'
import {
  createSleepSession,
  formatSleepDuration,
  getMinimalSleepHint,
  getWakeupPetReaction,
  MIN_MEANINGFUL_SLEEP_MIN,
} from './services/sleepService'
import {
  clearPetStorageAsync,
  createInitialPetState,
  exportPetBackupJson,
  loadPetStateAsync,
  loadPetStateSyncFallback,
  parsePetBackupJson,
  savePetStateAsync,
} from './services/storage'
import { speakPetText, stopPetSpeech, subscribeLipSync } from './services/ttsService'
import { fetchLiveWeather, getMinimalWeatherHint } from './services/weatherService'
import type {
  ChatImage,
  ChatTurn,
  ExpressionId,
  MemoryNote,
  PetAppState,
  PetSettings,
  PostcardItem,
  SnackId,
  SoundscapeId,
  WeatherState,
} from './types/pet'
import { uid } from './utils/id'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export default function App() {
  const [state, setState] = useState<PetAppState>(() => loadPetStateSyncFallback())
  const [hydratedFromIdb, setHydratedFromIdb] = useState(false)
  const [isReplying, setIsReplying] = useState(false)
  const [isSearching, setIsSearching] = useState(false)
  const [isRefreshingWeather, setIsRefreshingWeather] = useState(false)
  const [isSyncingHealth, setIsSyncingHealth] = useState(false)
  const [isWritingDiary, setIsWritingDiary] = useState(false)
  const [isCreatingPostcard, setIsCreatingPostcard] = useState(false)
  const [isStartingTrip, setIsStartingTrip] = useState(false)
  const [nearbyScanInfo, setNearbyScanInfo] = useState('')
  const [whisper, setWhisper] = useState('')
  const [toast, setToast] = useState('')
  const [notebookOpen, setNotebookOpen] = useState(false)
  const [notebookInitialTab, setNotebookInitialTab] = useState<NotebookTab>('memory')
  const [companionOpen, setCompanionOpen] = useState(false)
  const [companionInitialTab, setCompanionInitialTab] = useState<CareTab>('sleep')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [arrivalPostcard, setArrivalPostcard] = useState<PostcardItem | null>(null)
  const [tripSecondsLeft, setTripSecondsLeft] = useState(0)
  const autoDiaryLockRef = useRef(false)
  const tripCompleteLockRef = useRef(false)
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half')
  const [levelUpPulse, setLevelUpPulse] = useState(false)
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null)

  const [pomoRunning, setPomoRunning] = useState(false)
  const [pomoSecondsLeft, setPomoSecondsLeft] = useState(() => state.pomodoro.focusPresetMin * 60)
  const pomoEndAtRef = useRef<number>(0)

  const [activeSound, setActiveSound] = useState<SoundscapeId>('off')
  const [soundVolume, setSoundVolume] = useState(0.35)

  const stateRef = useRef(state)
  const whisperTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const petSeedRef = useRef(0)
  const isNative = isNativeAndroid()

  const showWhisper = useCallback((text: string) => {
    setWhisper(text)
    if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current)
    whisperTimerRef.current = window.setTimeout(() => setWhisper(''), 4400)
  }, [])

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3200)
  }, [])

  const triggerLevelUpCelebration = useCallback(
    (petName: string, stageTitle: string) => {
      void hapticSuccess()
      setLevelUpPulse(true)
      window.setTimeout(() => setLevelUpPulse(false), 1800)
      showToast(`✨ ${petName} 跟你更熟了：${stageTitle}`)
    },
    [showToast]
  )

  useEffect(() => {
    let cancelled = false
    void loadPetStateAsync().then((loaded) => {
      if (cancelled) return
      setState(loaded)
      setPomoSecondsLeft(loaded.pomodoro.focusPresetMin * 60)
      setHydratedFromIdb(true)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    stateRef.current = state
    if (!hydratedFromIdb) return
    const timer = window.setTimeout(() => {
      void savePetStateAsync(stateRef.current)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [state, hydratedFromIdb])

  // Sync document theme & Android native status bar
  useEffect(() => {
    document.documentElement.dataset.theme = state.settings.theme
    const prefersDark =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches
    const isDark =
      state.settings.theme === 'dark' || (state.settings.theme === 'system' && prefersDark)
    void syncNativeStatusBar(isDark)
  }, [state.settings.theme])

  // Sync pet state & bond stage into Android SharedPreferences for Overlay & Background AI Worker
  useEffect(() => {
    if (!hydratedFromIdb || !isNative) return
    const stage = getBondStage(state.pet.bond)
    const model = getActiveModelId(state.settings)
    const apiKey =
      state.settings.provider === 'gemini'
        ? state.settings.geminiApiKey
        : state.settings.compatApiKey
    const baseUrl =
      state.settings.provider === 'gemini' ? GEMINI_BASE_URL : state.settings.compatBaseUrl
    const weatherHint = getMinimalWeatherHint(state.weather, '天氣')
    const sleepHint = getMinimalSleepHint(state.sleep, '睡覺')

    void syncNativePetConfig({
      petName: state.pet.name,
      ownerName: state.pet.ownerName,
      bondStage: stage.id,
      bondLevel: stage.level,
      provider: state.settings.provider,
      apiKey,
      model,
      baseUrl,
      weatherHint,
      sleepHint,
    })
  }, [
    hydratedFromIdb,
    isNative,
    state.pet.name,
    state.pet.ownerName,
    state.pet.bond,
    state.settings,
    state.weather,
    state.sleep,
  ])

  // Re-schedule 4-stage gentle notifications only when stage level, name, or toggle changes
  const currentStageLevel = getBondStage(state.pet.bond).level
  useEffect(() => {
    if (!hydratedFromIdb || !isNative || !state.settings.notificationsEnabled) return
    void scheduleDailyPetNotifications(state.pet.name, stateRef.current.pet.bond)
  }, [hydratedFromIdb, isNative, state.settings.notificationsEnabled, state.pet.name, currentStageLevel])

  // Consume any pets/snacks performed on the Android Floating Desktop Pet when returning to the app
  useEffect(() => {
    if (!hydratedFromIdb || !isNative) return
    const syncOverlay = async () => {
      const pending = await consumePendingOverlayInteractions()
      if (pending.petCount <= 0 && pending.snackCount <= 0) return
      const bondGain = pending.petCount + pending.snackCount * 2
      const hintParts: string[] = []
      if (pending.petCount > 0) hintParts.push(`在桌面摸了你 ${pending.petCount} 次頭`)
      if (pending.snackCount > 0) hintParts.push(`在桌面遞了 ${pending.snackCount} 次點心`)
      setState((prev) => {
        const todayKey = getDateKeyForTimestamp(Date.now())
        return {
          ...prev,
          pet: {
            ...prev.pet,
            bond: prev.pet.bond + bondGain,
            totalPets: prev.pet.totalPets + pending.petCount,
            totalSnacks: prev.pet.totalSnacks + pending.snackCount,
            pendingTouchHint: `對方剛剛${hintParts.join('、')}`,
            lastInteractionAt: Date.now(),
          },
          dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
            ...cur,
            overlayPetsToday: cur.overlayPetsToday + pending.petCount,
            overlaySnacksToday: cur.overlaySnacksToday + pending.snackCount,
          })),
        }
      })
      showToast(`✨ 已同步剛剛桌面的互動（熟度 +${bondGain}）`)
    }
    void syncOverlay()
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncOverlay()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [hydratedFromIdb, isNative, showToast])

  useEffect(() => {
    return subscribeLipSync((_mouth, speaking, turnId) => {
      setSpeakingTurnId(speaking ? turnId : null)
    })
  }, [])

  useEffect(() => {
    return () => {
      petSleepAudio.stop()
      stopPetSpeech()
    }
  }, [])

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
  }, [hydratedFromIdb])

  const applyBondGain = useCallback(
    (delta: number, extraPatch?: Partial<PetAppState['pet']>) => {
      if (delta <= 0 && !extraPatch) return
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = Math.max(0, prev.pet.bond + delta)
        const afterStage = getBondStage(nextBond)
        const leveledUp = afterStage.level > beforeStage.level
        if (leveledUp) {
          triggerLevelUpCelebration(prev.pet.name, afterStage.title)
        }
        const todayKey = getDateKeyForTimestamp(Date.now())
        return {
          ...prev,
          pet: {
            ...prev.pet,
            ...extraPatch,
            bond: nextBond,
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
    [triggerLevelUpCelebration]
  )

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
      setState((prev) => ({
        ...prev,
        pomodoro: recordPomodoroComplete(prev.pomodoro, mins),
        pet: {
          ...prev.pet,
          bond: prev.pet.bond + 2,
          activeExpression: reaction.expression,
          pendingTouchHint: `對方剛完成 ${mins} 分鐘專注`,
          lastInteractionAt: Date.now(),
        },
      }))
      setPomoSecondsLeft(mins * 60)
    }

    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [pomoRunning, showToast, showWhisper])

  const handlePetTap = useCallback(() => {
    const snap = stateRef.current
    const reaction = pickPetReaction(snap.pet.bond, petSeedRef.current++)
    showWhisper(reaction.text)
    applyBondGain(1, {
      totalPets: snap.pet.totalPets + 1,
      activeExpression: reaction.expression,
      pendingTouchHint: '對方剛剛輕輕摸了你的頭',
    })
    const todayKey = getDateKeyForTimestamp(Date.now())
    setState((prev) => ({
      ...prev,
      dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
        ...cur,
        petsToday: cur.petsToday + 1,
      })),
    }))
  }, [applyBondGain, showWhisper])

  const handleGiveSnack = useCallback(
    (snackId: SnackId) => {
      const snap = stateRef.current
      const snack = SNACKS.find((s) => s.id === snackId)
      if (!snack) return
      const reaction = getSnackReaction(snap.pet.bond, snackId)
      showWhisper(reaction.text)
      applyBondGain(snack.bondGain, {
        totalSnacks: snap.pet.totalSnacks + 1,
        activeExpression: reaction.expression,
        pendingTouchHint: `對方剛剛拿了「${snack.label}」給你吃`,
      })
      const todayKey = getDateKeyForTimestamp(Date.now())
      setState((prev) => ({
        ...prev,
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          snacksToday: [...cur.snacksToday, snackId].slice(-12),
        })),
      }))
    },
    [applyBondGain, showWhisper]
  )

  const handleLogWater = useCallback(
    (ml: number) => {
      const snap = stateRef.current
      const { next, hitGoalNow } = addWaterIntake(snap.hydration, ml)
      const reaction = getWaterPetReaction(snap.pet.bond, hitGoalNow)
      if (hitGoalNow) void hapticSuccess()
      showWhisper(reaction.text)
      showToast(hitGoalNow ? `💧 今日喝水達標（${next.todayMl} ml）！` : `💧 已喝水 +${ml} ml`)
      setState((prev) => ({
        ...prev,
        hydration: next,
        pet: {
          ...prev.pet,
          bond: prev.pet.bond + (hitGoalNow ? 2 : 1),
          activeExpression: reaction.expression,
          pendingTouchHint: hitGoalNow ? '對方今天喝水達標了' : '對方剛喝了一杯水',
          lastInteractionAt: Date.now(),
        },
      }))
    },
    [showToast, showWhisper]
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
  }, [pomoRunning, pomoSecondsLeft, showWhisper])

  const handleResetPomo = useCallback(() => {
    setPomoRunning(false)
    pomoEndAtRef.current = 0
    setPomoSecondsLeft(stateRef.current.pomodoro.focusPresetMin * 60)
    setState((prev) => ({ ...prev, pet: { ...prev.pet, activeExpression: 'default' } }))
  }, [])

  const handleSelectPomoMinutes = useCallback((min: number) => {
    setState((prev) => ({ ...prev, pomodoro: { ...prev.pomodoro, focusPresetMin: min } }))
    setPomoSecondsLeft(min * 60)
  }, [])

  const runAutoDiaryIfNeeded = useCallback(async (trigger: 'open' | 'bedtime' | 'evening') => {
    if (autoDiaryLockRef.current) return
    const snap = stateRef.current
    const decision = decideAutoDiaryTarget(snap, trigger)
    if (!decision) return

    autoDiaryLockRef.current = true
    try {
      const entry = await generatePetDiaryEntry(snap, {
        targetDateKey: decision.targetDateKey,
        origin: 'auto',
        isYesterdayRecap: decision.isYesterdayRecap,
      })
      setState((prev) => {
        // Double-check against races before saving
        const alreadyExists = prev.diary.some(
          (d) => (d.dateKey ?? getDateKeyForTimestamp(d.createdAt)) === decision.targetDateKey
        )
        if (alreadyExists) return prev
        return { ...prev, diary: [entry, ...prev.diary].slice(0, 30) }
      })
    } finally {
      autoDiaryLockRef.current = false
    }
  }, [])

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
  }, [hydratedFromIdb, runAutoDiaryIfNeeded])

  const handleStartSleep = useCallback(() => {
    setState((prev) => ({
      ...prev,
      sleep: { ...prev.sleep, isSleeping: true, sleepStartedAt: Date.now() },
      pet: { ...prev.pet, activeExpression: '1desk' },
    }))
    window.setTimeout(() => {
      void runAutoDiaryIfNeeded('bedtime')
    }, 1600)
  }, [runAutoDiaryIfNeeded])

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

    setState((prev) => ({
      ...prev,
      sleep: {
        isSleeping: false,
        sleepStartedAt: null,
        sessions: [session, ...prev.sleep.sessions].slice(0, 30),
      },
      pet: {
        ...prev.pet,
        bond: prev.pet.bond + 2,
        activeExpression: reaction.expression,
        pendingTouchHint: `對方剛睡了 ${formatSleepDuration(session.durationMin)} 醒來`,
        lastInteractionAt: now,
      },
    }))
  }, [isNative, showToast, showWhisper])

  const handleSyncHealthSleep = useCallback(async () => {
    if (isSyncingHealth) return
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
      setIsSyncingHealth(false)
    }
  }, [isSyncingHealth, showToast])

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
    [showToast, showWhisper]
  )

  const handleDeleteSleepSession = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      sleep: { ...prev.sleep, sessions: prev.sleep.sessions.filter((s) => s.id !== id) },
    }))
  }, [])

  const handleGomokuReact = useCallback(
    (banter: string, expression: ExpressionId) => {
      showWhisper(banter)
      setState((prev) => ({ ...prev, pet: { ...prev.pet, activeExpression: expression } }))
    },
    [showWhisper]
  )

  const handleGomokuComplete = useCallback(
    (winner: 'user' | 'aibo' | 'draw') => {
      void hapticSuccess()
      const note =
        winner === 'user'
          ? '剛跟你下完一局五子棋，你贏了'
          : winner === 'aibo'
            ? '剛跟你下完一局五子棋，你贏不過我'
            : '剛跟你下完一局五子棋，兩個人平手'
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
    [applyBondGain, showToast]
  )

  const handleWriteDiary = useCallback(async () => {
    if (isWritingDiary) return
    setIsWritingDiary(true)
    try {
      const entry = await generatePetDiaryEntry(stateRef.current, { origin: 'manual' })
      setState((prev) => ({ ...prev, diary: [entry, ...prev.diary].slice(0, 30) }))
      showToast(`📓 ${stateRef.current.pet.name} 寫完今天這一頁了`)
    } finally {
      setIsWritingDiary(false)
    }
  }, [isWritingDiary, showToast])

  const handleDeleteDiary = useCallback((id: string) => {
    setState((prev) => ({ ...prev, diary: prev.diary.filter((d) => d.id !== id) }))
  }, [])

  const handleMarkDiariesRead = useCallback(() => {
    setState((prev) => {
      if (!prev.diary.some((d) => d.read === false)) return prev
      return {
        ...prev,
        diary: prev.diary.map((d) => (d.read === false ? { ...d, read: true } : d)),
      }
    })
  }, [])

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
    [showToast]
  )

  const finishActiveTrip = useCallback(
    async (recalledEarly: boolean) => {
      if (tripCompleteLockRef.current) return
      const snap = stateRef.current
      const trip = snap.outing.activeTrip
      if (!trip) return
      tripCompleteLockRef.current = true
      try {
        void cancelTripReturnNotification()
        const result = await completeSoloTrip({ state: snap, trip, recalledEarly })
        const todayKey = getDateKeyForTimestamp(Date.now())
        void hapticSuccess()
        showWhisper(result.postcard.caption)
        showToast(
          `🎒 ${snap.pet.name} 從「${trip.spotName}」回來了，帶回 ${result.souvenir.emoji} ${result.souvenir.name}！`
        )
        setState((prev) => {
          const hasSouvenir = prev.outing.souvenirs.some((s) => s.id === result.souvenir.id)
          const nextSouvenirs = hasSouvenir
            ? prev.outing.souvenirs
            : [result.souvenir, ...prev.outing.souvenirs].slice(0, 60)
          const nextVisited = prev.outing.visitedSpotIds.includes(trip.spotId)
            ? prev.outing.visitedSpotIds
            : [...prev.outing.visitedSpotIds, trip.spotId]
          return {
            ...prev,
            pet: {
              ...prev.pet,
              bond: prev.pet.bond + 3,
              activeExpression: '3clever',
              pendingTouchHint: result.touchHint,
              lastInteractionAt: Date.now(),
            },
            outing: {
              activeTrip: null,
              postcards: [result.postcard, ...prev.outing.postcards].slice(0, 24),
              souvenirs: nextSouvenirs,
              visitedSpotIds: nextVisited,
            },
            dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
              ...cur,
              outingsToday: [...(cur.outingsToday ?? []), result.diaryNote].slice(-6),
            })),
          }
        })
        setArrivalPostcard(result.postcard)
      } finally {
        tripCompleteLockRef.current = false
      }
    },
    [showToast, showWhisper]
  )

  // Track solo-trip return countdown and auto-complete upon arrival
  useEffect(() => {
    if (!hydratedFromIdb) return
    const trip = state.outing.activeTrip
    if (!trip) return

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((trip.returnAt - Date.now()) / 1000))
      setTripSecondsLeft(remaining)
      if (remaining <= 0) {
        void finishActiveTrip(false)
      }
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [hydratedFromIdb, state.outing.activeTrip, finishActiveTrip])

  const handleScanNearbyPois = useCallback(
    async (radiusMeters: number) => {
      if (isStartingTrip) return
      setIsStartingTrip(true)
      try {
        const fallbackCity =
          stateRef.current.weather.manualCity || stateRef.current.weather.current?.city
        const coords = await fetchCurrentCoords(fallbackCity)
        const pois = await fetchNearbyRealPois(coords.lat, coords.lon, radiusMeters)
        const srcLabel =
          coords.source === 'city_fallback'
            ? `以「${coords.cityFallbackName ?? '台北'}」為中心`
            : '以你目前 GPS 位置為中心'
        if (pois.length > 0) {
          const msg = `📡 ${srcLabel} ${formatDistanceLabel(radiusMeters)}內找到 ${pois.length} 個真實地點可以去玩！`
          setNearbyScanInfo(msg)
          showToast(msg)
        } else {
          const msg = `📡 ${srcLabel}暫時沒掃到公開景點，出發時會自動切換經典微景點。`
          setNearbyScanInfo(msg)
          showToast(msg)
        }
      } finally {
        setIsStartingTrip(false)
      }
    },
    [isStartingTrip, showToast]
  )

  const handleStartSoloTrip = useCallback(
    async (opts: {
      snackId: SnackId
      durationMin: number
      useGps: boolean
      radiusMeters: number
    }) => {
      if (isStartingTrip) return
      setIsStartingTrip(true)
      try {
        const snap = stateRef.current
        let trip = null as ReturnType<typeof buildActiveTrip> | null
        let fellBackFromGps = false

        if (opts.useGps) {
          const fallbackCity = snap.weather.manualCity || snap.weather.current?.city
          const coords = await fetchCurrentCoords(fallbackCity)
          const pois = await fetchNearbyRealPois(coords.lat, coords.lon, opts.radiusMeters)
          const picked = pickRealPoiForTrip(pois, snap.outing.visitedSpotIds)
          if (picked) {
            trip = buildRealGpsTrip({
              poi: picked,
              snackId: opts.snackId,
              durationMin: opts.durationMin,
            })
          } else {
            fellBackFromGps = true
          }
        }

        if (!trip) {
          trip = buildActiveTrip({
            bond: snap.pet.bond,
            snackId: opts.snackId,
            durationMin: opts.durationMin,
            visitedSpotIds: snap.outing.visitedSpotIds,
          })
        }

        void hapticLight()
        setTripSecondsLeft(opts.durationMin * 60)
        setState((prev) => ({
          ...prev,
          outing: {
            ...prev.outing,
            activeTrip: trip,
          },
          pet: {
            ...prev.pet,
            activeExpression: '3clever',
            lastInteractionAt: Date.now(),
          },
        }))
        const dirText = trip.isRealGps ? `（${trip.regionLabel}）` : ''
        showWhisper(`我去「${trip.spotName}」${dirText}繞一下喔，等等帶小東西回來！`)
        showToast(
          fellBackFromGps
            ? `附近暫無公開地點，改去「${trip.spotName}」散步（約 ${opts.durationMin} 分鐘）`
            : `${trip.isRealGps ? '📍' : '🎒'} ${snap.pet.name} 出發去「${trip.spotName}」${dirText}囉（約 ${opts.durationMin} 分鐘）`
        )
        if (snap.settings.notificationsEnabled) {
          void scheduleTripReturnNotification(
            `🐾 ${snap.pet.name} 散步回來了`,
            `我剛去「${trip.spotName}」逛了一圈，帶了明信片和小紀念品回來給你看！`,
            opts.durationMin * 60_000
          )
        }
      } finally {
        setIsStartingTrip(false)
      }
    },
    [isStartingTrip, showToast, showWhisper]
  )

  const handleCreatePhotoOuting = useCallback(
    async (image: ChatImage, placeLabel: string) => {
      if (isCreatingPostcard) return
      setIsCreatingPostcard(true)
      try {
        const snap = stateRef.current
        const result = await createPhotoOutingPostcard({
          state: snap,
          image,
          placeLabel,
        })
        const todayKey = getDateKeyForTimestamp(Date.now())
        void hapticSuccess()
        showWhisper(result.postcard.caption)
        showToast(`📷 已沖洗好「${result.postcard.placeLabel}」拍立得合照（熟度 +3）`)
        setState((prev) => ({
          ...prev,
          pet: {
            ...prev.pet,
            bond: prev.pet.bond + 3,
            activeExpression: '4OAO',
            pendingTouchHint: result.touchHint,
            lastInteractionAt: Date.now(),
          },
          outing: {
            ...prev.outing,
            postcards: [result.postcard, ...prev.outing.postcards].slice(0, 24),
          },
          dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
            ...cur,
            photosShared: cur.photosShared + 1,
            outingsToday: [...(cur.outingsToday ?? []), result.diaryNote].slice(-6),
          })),
        }))
        setCompanionOpen(false)
        setArrivalPostcard(result.postcard)
      } finally {
        setIsCreatingPostcard(false)
      }
    },
    [isCreatingPostcard, showToast, showWhisper]
  )

  const handleSavePostcard = useCallback(
    async (card: PostcardItem) => {
      if (!card.imageDataUrl) {
        showToast('這張明信片沒有可匯出的圖片')
        return
      }
      try {
        const safePlace = card.placeLabel.replace(/\s+/g, '_')
        const msg = await exportPostcardImageNativeOrWeb(
          `aibo-postcard-${safePlace}.jpg`,
          card.imageDataUrl
        )
        showToast(`🖼️ ${msg}`)
      } catch (err) {
        showToast(err instanceof Error ? err.message : '儲存明信片失敗')
      }
    },
    [showToast]
  )

  const handleDeletePostcard = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      outing: {
        ...prev.outing,
        postcards: prev.outing.postcards.filter((c) => c.id !== id),
      },
    }))
  }, [])

  const handleMarkPostcardsRead = useCallback(() => {
    setState((prev) => {
      if (!prev.outing.postcards.some((c) => c.read === false)) return prev
      return {
        ...prev,
        outing: {
          ...prev.outing,
          postcards: prev.outing.postcards.map((c) =>
            c.read === false ? { ...c, read: true } : c
          ),
        },
      }
    })
  }, [])

  const handleToggleLikeTurn = useCallback(
    (turnId: string) => {
      setState((prev) => {
        const target = prev.turns.find((t) => t.id === turnId)
        if (!target) return prev
        const nextLiked = !target.liked
        if (nextLiked) showToast('★ 已記住這句自然語氣')
        return {
          ...prev,
          turns: prev.turns.map((t) => (t.id === turnId ? { ...t, liked: nextLiked } : t)),
        }
      })
    },
    [showToast]
  )

  const handleRefreshWeatherGps = useCallback(async () => {
    if (isRefreshingWeather) return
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
      setIsRefreshingWeather(false)
    }
  }, [isRefreshingWeather, showToast])

  const handleSelectCity = useCallback(
    async (city: string) => {
      if (isRefreshingWeather) return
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
        setIsRefreshingWeather(false)
      }
    },
    [isRefreshingWeather, showToast]
  )

  const handleChangeAccessoryMode = useCallback((accessoryMode: WeatherState['accessoryMode']) => {
    setState((prev) => ({ ...prev, weather: { ...prev.weather, accessoryMode } }))
  }, [])

  const handleChangeSound = useCallback(
    (id: SoundscapeId) => {
      setActiveSound(id)
      petSleepAudio.play(id, soundVolume)
    },
    [soundVolume]
  )

  const handleChangeSoundVolume = useCallback((vol: number) => {
    setSoundVolume(vol)
    petSleepAudio.setVolume(vol)
  }, [])

  const handleSend = useCallback(
    async (rawText: string, images: ChatImage[], forceSearch: boolean) => {
      const text = rawText.trim()
      if ((!text && images.length === 0) || isReplying) return

      const snap = stateRef.current
      const now = Date.now()
      const touchHint = snap.pet.pendingTouchHint

      const userTurn: ChatTurn = {
        id: uid('u'),
        role: 'user',
        bubbles: text ? [text] : [],
        images: images.length > 0 ? images : undefined,
        createdAt: now,
        actionNote: touchHint ? touchHint.replace(/^對方/, '你') : undefined,
      }

      const assistantId = uid('a')
      const assistantPlaceholder: ChatTurn = {
        id: assistantId,
        role: 'assistant',
        bubbles: [],
        createdAt: now + 1,
        isPending: true,
      }

      const turnsForModel = [...snap.turns, userTurn]

      const todayKey = getDateKeyForTimestamp(now)
      setState((prev) => ({
        ...prev,
        pet: { ...prev.pet, pendingTouchHint: null, lastInteractionAt: now },
        turns: [...prev.turns, userTurn, assistantPlaceholder],
        dailyLogs: updateDailyLogMap(prev.dailyLogs, todayKey, (cur) => ({
          ...cur,
          chatCount: cur.chatCount + 1,
          photosShared: cur.photosShared + images.length,
        })),
      }))
      setIsReplying(true)

      try {
        const recall = await selectMemoriesForTurn({
          memories: snap.memories,
          queryText: text,
          settings: snap.settings,
          coreLimit: 6,
          recalledLimit: 3,
        })

        const weatherHint = getMinimalWeatherHint(snap.weather, text)
        const sleepHint = getMinimalSleepHint(snap.sleep, text, now)
        const likedVoicePairs = extractLikedVoicePairs(snap.turns, 2)

        let searchFact = ''
        if (text && shouldRunSearchSidecar(text, forceSearch)) {
          setIsSearching(true)
          try {
            const fact = await runSearchSidecar(text, snap.settings)
            if (fact) searchFact = fact
          } finally {
            setIsSearching(false)
          }
        }

        const petForTurn =
          snap.outing.activeTrip && !snap.pet.pendingTouchHint
            ? {
                ...snap.pet,
                pendingTouchHint: `你正背小背包在「${snap.outing.activeTrip.spotName}」散步，邊走邊回對方`,
              }
            : snap.pet

        const replyRes = await generatePetReply({
          settings: snap.settings,
          pet: petForTurn,
          memories: snap.memories,
          coreMemories: recall.core,
          recalledMemories: recall.recalled,
          likedVoicePairs,
          weatherHint,
          sleepHint,
          searchFact,
          turns: turnsForModel,
        })

        if (replyRes.fellBackFrom) {
          showToast(`免費額度滿了，已暫時切換為 ${replyRes.modelUsed} 繼續陪你`)
        }

        const bubbles = replyRes.bubbles
        const fullReply = bubbles.join(' ')
        const expr = inferExpressionFromReply(fullReply, text)

        for (let i = 0; i < bubbles.length; i++) {
          if (i > 0) {
            const delay = Math.min(950, Math.max(460, bubbles[i].length * 28))
            await sleep(delay)
          }
          const isLast = i === bubbles.length - 1
          const visibleBubbles = bubbles.slice(0, i + 1)

          setState((prev) => ({
            ...prev,
            pet: {
              ...prev.pet,
              activeExpression: expr,
              ...(isLast ? { totalChats: prev.pet.totalChats + 1, lastInteractionAt: Date.now() } : {}),
            },
            turns: prev.turns.map((t) =>
              t.id === assistantId
                ? {
                    ...t,
                    bubbles: visibleBubbles,
                    isPending: !isLast,
                    createdAt: Date.now(),
                  }
                : t
            ),
          }))
        }

        const latestSettings = stateRef.current.settings
        if (latestSettings.ttsEnabled && latestSettings.ttsAutoSpeak && fullReply.trim()) {
          speakPetText(fullReply, {
            rate: latestSettings.ttsRate,
            pitch: latestSettings.ttsPitch,
            turnId: assistantId,
          })
        }

        if (text) {
          void observeTurnInBackground({
            settings: snap.settings,
            userText: text,
            petReply: fullReply,
            existingMemories: snap.memories,
            currentOwnerName: snap.pet.ownerName,
          }).then((obs) => {
            setState((prev) => {
              const beforeStage = getBondStage(prev.pet.bond)
              const nextBond = prev.pet.bond + obs.bondDelta
              const afterStage = getBondStage(nextBond)
              if (afterStage.level > beforeStage.level) {
                triggerLevelUpCelebration(prev.pet.name, afterStage.title)
              }

              const addedMemories: MemoryNote[] = []
              for (const item of obs.newMemories) {
                if (!isDuplicateMemory(item.text, [...prev.memories, ...addedMemories])) {
                  addedMemories.push({
                    id: uid('mem'),
                    text: item.text,
                    createdAt: Date.now(),
                    source: 'auto',
                    tier: prev.memories.length + addedMemories.length < 6 ? 'core' : 'archival',
                    embedding: item.embedding,
                    embeddingModel: item.embeddingModel,
                  })
                }
              }

              return {
                ...prev,
                pet: {
                  ...prev.pet,
                  bond: nextBond,
                  ownerName: obs.detectedOwnerName || prev.pet.ownerName,
                },
                memories:
                  addedMemories.length > 0 ? [...addedMemories, ...prev.memories] : prev.memories,
              }
            })
          })
        } else if (images.length > 0) {
          applyBondGain(2)
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '好像斷線了，待會再試一次看看。'
        setState((prev) => ({
          ...prev,
          turns: prev.turns.map((t) =>
            t.id === assistantId
              ? { ...t, bubbles: [errMsg], isPending: false, isError: true }
              : t
          ),
        }))
      } finally {
        setIsSearching(false)
        setIsReplying(false)
      }
    },
    [applyBondGain, isReplying, showToast, triggerLevelUpCelebration]
  )

  const handleSpeakTurn = useCallback(
    (turnId: string, text: string) => {
      const s = stateRef.current.settings
      const ok = speakPetText(text, { rate: s.ttsRate, pitch: s.ttsPitch, turnId })
      if (!ok) showToast('這個裝置暫時無法朗讀語音')
    },
    [showToast]
  )

  const handleUpdateSettings = useCallback((patch: Partial<PetSettings>) => {
    setState((prev) => ({ ...prev, settings: { ...prev.settings, ...patch } }))
  }, [])

  const handleAddMemory = useCallback((text: string) => {
    setState((prev) => {
      if (isDuplicateMemory(text, prev.memories)) return prev
      return {
        ...prev,
        memories: [
          { id: uid('mem'), text, createdAt: Date.now(), source: 'manual', tier: 'core' },
          ...prev.memories,
        ],
      }
    })
  }, [])

  const handleDeleteMemory = useCallback((id: string) => {
    setState((prev) => ({ ...prev, memories: prev.memories.filter((m) => m.id !== id) }))
  }, [])

  const handleExportBackup = useCallback(async () => {
    try {
      const json = exportPetBackupJson(stateRef.current)
      const filename = `aibo-pet-backup-${new Date().toISOString().slice(0, 10)}.json`
      const msg = await exportBackupNativeOrWeb(filename, json)
      showToast(msg)
    } catch (err) {
      showToast(err instanceof Error ? err.message : '匯出備份失敗')
    }
  }, [showToast])

  const handleImportBackup = useCallback(
    (rawText: string) => {
      try {
        const restored = parsePetBackupJson(rawText, stateRef.current.settings)
        setState(restored)
        setSettingsOpen(false)
        showToast('已成功還原 Aibo 的記憶與熟悉度')
      } catch (err) {
        showToast(err instanceof Error ? err.message : '匯入備份失敗')
      }
    },
    [showToast]
  )

  const handleClearChat = useCallback(() => {
    setState((prev) => ({ ...prev, turns: [] }))
    setSettingsOpen(false)
    showToast('已清空聊天紀錄（保留熟度與小本本）')
  }, [showToast])

  const handleResetAll = useCallback(() => {
    void clearPetStorageAsync()
    const fresh = createInitialPetState()
    fresh.settings = { ...stateRef.current.settings }
    setState(fresh)
    setPomoRunning(false)
    setPomoSecondsLeft(fresh.pomodoro.focusPresetMin * 60)
    setSettingsOpen(false)
    showToast('已回到初見那一天，重新認識吧')
  }, [showToast])

  const stage = getBondStage(state.pet.bond)
  const hasKey = hasConfiguredKey(state.settings)
  const anySheetOpen = notebookOpen || companionOpen || settingsOpen || Boolean(arrivalPostcard)
  const unreadDiaryCount = useMemo(
    () => state.diary.filter((d) => d.read === false).length,
    [state.diary]
  )
  const unreadPostcardCount = useMemo(
    () => state.outing.postcards.filter((c) => c.read === false).length,
    [state.outing.postcards]
  )
  const totalUnreadCollections = unreadDiaryCount + unreadPostcardCount
  const likedTurns = useMemo(
    () => state.turns.filter((t) => t.role === 'assistant' && t.liked && !t.isError),
    [state.turns]
  )

  return (
    <div className={`pet-shell ${anySheetOpen ? 'sheet-depth-open' : ''}`}>
      <header className="top-bar">
        <div className="brand-group">
          <img src="./models/ug/icon.png" alt={state.pet.name} className="brand-avatar" />
          <div className="brand-title-wrap">
            <h1 className="brand-title">{state.pet.name}</h1>
            <span className="brand-subtitle">
              {stage.title} · {stage.subtitle}
            </span>
          </div>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="icon-pill-btn"
            onClick={() => {
              setCompanionInitialTab('sleep')
              setCompanionOpen(true)
            }}
            aria-label="開啟小窩陪伴"
          >
            <Sparkles size={15} />
            <span className="btn-label">陪伴</span>
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            onClick={() => {
              if (unreadPostcardCount > 0) {
                setNotebookInitialTab('album')
                handleMarkPostcardsRead()
              } else if (unreadDiaryCount > 0) {
                setNotebookInitialTab('diary')
                handleMarkDiariesRead()
              } else {
                setNotebookInitialTab('memory')
              }
              setNotebookOpen(true)
            }}
            aria-label="開啟小本本與收藏"
          >
            <BookHeart size={15} />
            <span className="btn-label">小本本</span>
            {state.memories.length > 0 && (
              <span className="badge-count">{state.memories.length}</span>
            )}
            {totalUnreadCollections > 0 && <span className="unread-dot" aria-label="有未讀小手帳或明信片" />}
          </button>

          <button
            type="button"
            className={`icon-pill-btn ${!hasKey ? 'attention' : ''}`}
            onClick={() => setSettingsOpen(true)}
            aria-label="開啟設定"
          >
            <Settings size={15} />
            <span className="btn-label">{hasKey ? '設定' : '接上 Gemini'}</span>
          </button>
        </div>
      </header>

      <main className={`room-layout snap-${sheetSnap}`}>
        <PetStage
          pet={state.pet}
          live2dEnabled={state.settings.live2dEnabled}
          weather={state.weather}
          pomoRunning={pomoRunning}
          pomoSecondsLeft={pomoSecondsLeft}
          activeTrip={state.outing.activeTrip}
          tripSecondsLeft={tripSecondsLeft}
          whisper={whisper}
          sheetSnap={sheetSnap}
          levelUpPulse={levelUpPulse}
          onPetTap={handlePetTap}
          onGiveSnack={handleGiveSnack}
          onOpenCompanion={() => {
            setCompanionInitialTab('sleep')
            setCompanionOpen(true)
          }}
          onOpenOuting={() => {
            setCompanionInitialTab('outing')
            setCompanionOpen(true)
          }}
          onRecallTrip={() => void finishActiveTrip(true)}
          onExpandStage={() => setSheetSnap('half')}
        />

        <ChatRoom
          pet={state.pet}
          turns={state.turns}
          isReplying={isReplying}
          isSearching={isSearching}
          hasApiKey={hasKey}
          ttsEnabled={state.settings.ttsEnabled}
          speakingTurnId={speakingTurnId}
          sheetSnap={sheetSnap}
          onChangeSheetSnap={setSheetSnap}
          onSend={(text, imgs, search) => void handleSend(text, imgs, search)}
          onSpeakTurn={handleSpeakTurn}
          onStopSpeech={stopPetSpeech}
          onToggleLikeTurn={handleToggleLikeTurn}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </main>

      {state.sleep.isSleeping && state.sleep.sleepStartedAt && (
        <SleepSanctuary
          petName={state.pet.name}
          bond={state.pet.bond}
          sleepStartedAt={state.sleep.sleepStartedAt}
          activeSound={activeSound}
          soundVolume={soundVolume}
          onChangeSound={handleChangeSound}
          onChangeSoundVolume={handleChangeSoundVolume}
          onWakeUp={handleWakeUp}
        />
      )}

      <CompanionDrawer
        key={`care-${companionOpen ? companionInitialTab : 'closed'}`}
        open={companionOpen}
        initialTab={companionInitialTab}
        onClose={() => setCompanionOpen(false)}
        petName={state.pet.name}
        bond={state.pet.bond}
        weather={state.weather}
        isRefreshingWeather={isRefreshingWeather}
        onRefreshWeatherGps={() => void handleRefreshWeatherGps()}
        onSelectCity={(city) => void handleSelectCity(city)}
        onChangeAccessoryMode={handleChangeAccessoryMode}
        hydration={state.hydration}
        onLogWater={handleLogWater}
        pomodoro={state.pomodoro}
        pomoRunning={pomoRunning}
        pomoSecondsLeft={pomoSecondsLeft}
        onStartPausePomo={handleStartPausePomo}
        onResetPomo={handleResetPomo}
        onSelectPomoMinutes={handleSelectPomoMinutes}
        sleep={state.sleep}
        onStartSleep={handleStartSleep}
        onAddManualSleep={handleAddManualSleep}
        onDeleteSleepSession={handleDeleteSleepSession}
        isNativeAndroid={isNative}
        isSyncingHealth={isSyncingHealth}
        onSyncHealthSleep={() => void handleSyncHealthSleep()}
        activeSound={activeSound}
        soundVolume={soundVolume}
        onChangeSound={handleChangeSound}
        onChangeSoundVolume={handleChangeSoundVolume}
        onGomokuReact={handleGomokuReact}
        onGomokuComplete={handleGomokuComplete}
        activeTrip={state.outing.activeTrip}
        tripSecondsLeft={tripSecondsLeft}
        visitedSpotCount={state.outing.visitedSpotIds.length}
        souvenirCount={state.outing.souvenirs.length}
        isCreatingPostcard={isCreatingPostcard}
        isStartingTrip={isStartingTrip}
        nearbyScanInfo={nearbyScanInfo}
        onCreatePhotoOuting={handleCreatePhotoOuting}
        onStartSoloTrip={handleStartSoloTrip}
        onScanNearbyPois={handleScanNearbyPois}
        onRecallTrip={() => void finishActiveTrip(true)}
        onOpenAlbum={() => {
          setNotebookInitialTab('album')
          handleMarkPostcardsRead()
          setNotebookOpen(true)
        }}
      />

      <NotebookDrawer
        key={`nb-${notebookOpen ? notebookInitialTab : 'closed'}`}
        open={notebookOpen}
        initialTab={notebookInitialTab}
        pet={state.pet}
        memories={state.memories}
        diary={state.diary}
        unreadDiaryCount={unreadDiaryCount}
        autoDiaryEnabled={state.settings.autoDiaryEnabled}
        postcards={state.outing.postcards}
        souvenirs={state.outing.souvenirs}
        unreadPostcardCount={unreadPostcardCount}
        likedTurns={likedTurns}
        isWritingDiary={isWritingDiary}
        onClose={() => setNotebookOpen(false)}
        onUpdateOwnerName={(ownerName) =>
          setState((prev) => ({ ...prev, pet: { ...prev.pet, ownerName } }))
        }
        onUpdatePetName={(name) =>
          setState((prev) => ({ ...prev, pet: { ...prev.pet, name: name || 'Aibo' } }))
        }
        onSetBond={(bond) => {
          setState((prev) => ({ ...prev, pet: { ...prev.pet, bond } }))
          const nextStage = getBondStage(bond)
          showToast(`已切換到「Lv.${nextStage.level} ${nextStage.title}」體驗`)
        }}
        onAddMemory={handleAddMemory}
        onDeleteMemory={handleDeleteMemory}
        onToggleLikeTurn={handleToggleLikeTurn}
        onWriteDiary={() => void handleWriteDiary()}
        onDeleteDiary={handleDeleteDiary}
        onReplyDiary={handleReplyDiary}
        onMarkDiariesRead={handleMarkDiariesRead}
        onMarkPostcardsRead={handleMarkPostcardsRead}
        onSavePostcard={(card) => void handleSavePostcard(card)}
        onDeletePostcard={handleDeletePostcard}
        onOpenOuting={() => {
          setCompanionInitialTab('outing')
          setCompanionOpen(true)
        }}
      />

      <SettingsModal
        open={settingsOpen}
        settings={state.settings}
        pet={state.pet}
        memories={state.memories}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onExportBackup={() => void handleExportBackup()}
        onImportBackup={handleImportBackup}
        onClearChat={handleClearChat}
        onResetAll={handleResetAll}
        onToast={showToast}
      />

      {arrivalPostcard && (
        <div
          className="postcard-lightbox"
          onClick={() => {
            handleMarkPostcardsRead()
            setArrivalPostcard(null)
          }}
        >
          <div className="postcard-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 15, fontWeight: 700, textAlign: 'center', marginBottom: 8 }}>
              {arrivalPostcard.kind === 'photo_outing'
                ? `📷 跟 ${state.pet.name} 一起看到了「${arrivalPostcard.placeLabel}」`
                : `🎒 ${state.pet.name} 從「${arrivalPostcard.placeLabel}」回來囉！`}
            </div>
            {arrivalPostcard.imageDataUrl && (
              <img
                src={arrivalPostcard.imageDataUrl}
                alt={arrivalPostcard.placeLabel}
                className="postcard-lightbox-img"
              />
            )}
            {arrivalPostcard.souvenir && (
              <div className="postcard-souvenir-banner">
                🎁 路邊帶回紀念品：{arrivalPostcard.souvenir.emoji} {arrivalPostcard.souvenir.name}
              </div>
            )}
            <div className="postcard-lightbox-actions">
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                onClick={() => void handleSavePostcard(arrivalPostcard)}
              >
                <Download size={14} /> 儲存／分享
              </button>
              {typeof arrivalPostcard.destLat === 'number' &&
                typeof arrivalPostcard.destLon === 'number' && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${arrivalPostcard.destLat},${arrivalPostcard.destLon}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary"
                    style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  >
                    🗺️ 地圖
                  </a>
                )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  handleMarkPostcardsRead()
                  setArrivalPostcard(null)
                }}
              >
                收進相簿
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast-bar" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
