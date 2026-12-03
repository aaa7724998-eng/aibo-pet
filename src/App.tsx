import { BookHeart, Settings, Sparkles } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChatRoom } from './components/ChatRoom'
import { CompanionDrawer } from './components/CompanionDrawer'
import { NotebookDrawer } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { SettingsModal } from './components/SettingsModal'
import { SleepSanctuary } from './components/SleepSanctuary'
import { hasConfiguredKey, SNACKS } from './config/models'
import { generatePetReply } from './services/aiClient'
import { getBondStage, getSnackReaction, pickPetReaction } from './services/bondStages'
import {
  addWaterIntake,
  getPomodoroPetReaction,
  getWaterPetReaction,
  playSoftBellChime,
  recordPomodoroComplete,
} from './services/companionCare'
import { generatePetDiaryEntry } from './services/diaryService'
import { selectMemoriesForTurn } from './services/hippocampus'
import { isDuplicateMemory, observeTurnInBackground } from './services/memoryObserver'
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
  const [isWritingDiary, setIsWritingDiary] = useState(false)
  const [whisper, setWhisper] = useState('')
  const [toast, setToast] = useState('')
  const [notebookOpen, setNotebookOpen] = useState(false)
  const [companionOpen, setCompanionOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [compactMobile, setCompactMobile] = useState(false)
  const [speakingTurnId, setSpeakingTurnId] = useState<string | null>(null)

  // Pomodoro timer state (wall-clock accurate)
  const [pomoRunning, setPomoRunning] = useState(false)
  const [pomoSecondsLeft, setPomoSecondsLeft] = useState(() => state.pomodoro.focusPresetMin * 60)
  const pomoEndAtRef = useRef<number>(0)

  // Sleep white-noise audio state
  const [activeSound, setActiveSound] = useState<SoundscapeId>('off')
  const [soundVolume, setSoundVolume] = useState(0.35)

  const stateRef = useRef(state)
  const whisperTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const petSeedRef = useRef(0)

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

  useEffect(() => {
    document.documentElement.dataset.theme = state.settings.theme
  }, [state.settings.theme])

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
          setState((prev) => ({
            ...prev,
            weather: { ...prev.weather, current: snap },
          }))
        })
        .catch(() => {
          // silent offline fail
        })
    }, 1500)
    return () => window.clearTimeout(timer)
  }, [hydratedFromIdb])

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

  const applyBondGain = useCallback(
    (delta: number, extraPatch?: Partial<PetAppState['pet']>) => {
      if (delta <= 0 && !extraPatch) return
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = Math.max(0, prev.pet.bond + delta)
        const afterStage = getBondStage(nextBond)
        if (afterStage.level > beforeStage.level) {
          showToast(`✨ ${prev.pet.name} 跟你更熟了：${afterStage.title}`)
        }
        return {
          ...prev,
          pet: {
            ...prev.pet,
            ...extraPatch,
            bond: nextBond,
            lastInteractionAt: Date.now(),
          },
        }
      })
    },
    [showToast]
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
    },
    [applyBondGain, showWhisper]
  )

  const handleLogWater = useCallback(
    (ml: number) => {
      const snap = stateRef.current
      const { next, hitGoalNow } = addWaterIntake(snap.hydration, ml)
      const reaction = getWaterPetReaction(snap.pet.bond, hitGoalNow)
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

  // Sleep Sanctuary handlers
  const handleStartSleep = useCallback(() => {
    setState((prev) => ({
      ...prev,
      sleep: {
        ...prev.sleep,
        isSleeping: true,
        sleepStartedAt: Date.now(),
      },
      pet: {
        ...prev.pet,
        activeExpression: '1desk',
      },
    }))
  }, [])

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
    showWhisper(reaction.text)
    showToast(`☀️ 早安！本次睡眠 ${formatSleepDuration(session.durationMin)}（${session.score} 分）`)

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
  }, [showToast, showWhisper])

  const handleAddManualSleep = useCallback(
    (hours: number, bedHour: number) => {
      const now = new Date()
      const start = new Date(now)
      if (bedHour >= 18) {
        start.setDate(start.getDate() - 1)
      }
      start.setHours(bedHour, 0, 0, 0)
      const startMs = start.getTime()
      const endMs = startMs + Math.round(hours * 60) * 60_000
      const session = createSleepSession({
        startTimeMs: startMs,
        endTimeMs: endMs,
        source: 'manual',
      })
      const reaction = getWakeupPetReaction(stateRef.current.pet.bond, session)
      showWhisper(reaction.text)
      showToast(`🌙 已記下昨晚睡眠 ${formatSleepDuration(session.durationMin)}（${session.score} 分）`)
      setState((prev) => ({
        ...prev,
        sleep: {
          ...prev.sleep,
          sessions: [session, ...prev.sleep.sessions].slice(0, 30),
        },
        pet: {
          ...prev.pet,
          activeExpression: reaction.expression,
        },
      }))
    },
    [showToast, showWhisper]
  )

  const handleDeleteSleepSession = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      sleep: {
        ...prev.sleep,
        sessions: prev.sleep.sessions.filter((s) => s.id !== id),
      },
    }))
  }, [])

  // Gomoku handlers
  const handleGomokuReact = useCallback(
    (banter: string, expression: ExpressionId) => {
      showWhisper(banter)
      setState((prev) => ({
        ...prev,
        pet: { ...prev.pet, activeExpression: expression },
      }))
    },
    [showWhisper]
  )

  const handleGomokuComplete = useCallback(
    (winner: 'user' | 'aibo' | 'draw') => {
      const note =
        winner === 'user'
          ? '剛跟你下完一局五子棋，你贏了'
          : winner === 'aibo'
            ? '剛跟你下完一局五子棋，你贏不過我'
            : '剛跟你下完一局五子棋，兩個人平手'
      applyBondGain(2, { pendingTouchHint: note })
      showToast('♟️ 五子棋完局，熟度 +2')
    },
    [applyBondGain, showToast]
  )

  // Pet Diary handlers
  const handleWriteDiary = useCallback(async () => {
    if (isWritingDiary) return
    setIsWritingDiary(true)
    try {
      const entry = await generatePetDiaryEntry(stateRef.current)
      setState((prev) => ({
        ...prev,
        diary: [entry, ...prev.diary].slice(0, 30),
      }))
      showToast(`📓 ${stateRef.current.pet.name} 寫完今天這一頁了`)
    } finally {
      setIsWritingDiary(false)
    }
  }, [isWritingDiary, showToast])

  const handleDeleteDiary = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      diary: prev.diary.filter((d) => d.id !== id),
    }))
  }, [])

  const handleToggleLikeTurn = useCallback(
    (turnId: string) => {
      setState((prev) => {
        const target = prev.turns.find((t) => t.id === turnId)
        if (!target) return prev
        const nextLiked = !target.liked
        if (nextLiked) {
          showToast('★ 已記住這句自然語氣')
        }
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
    setState((prev) => ({
      ...prev,
      weather: { ...prev.weather, accessoryMode },
    }))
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

      setState((prev) => ({
        ...prev,
        pet: {
          ...prev.pet,
          pendingTouchHint: null,
          lastInteractionAt: now,
        },
        turns: [...prev.turns, userTurn, assistantPlaceholder],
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

        const replyRes = await generatePetReply({
          settings: snap.settings,
          pet: snap.pet,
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
                showToast(`✨ ${prev.pet.name} 跟你更熟了：${afterStage.title}`)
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
              ? {
                  ...t,
                  bubbles: [errMsg],
                  isPending: false,
                  isError: true,
                }
              : t
          ),
        }))
      } finally {
        setIsSearching(false)
        setIsReplying(false)
      }
    },
    [applyBondGain, isReplying, showToast]
  )

  const handleSpeakTurn = useCallback(
    (turnId: string, text: string) => {
      const s = stateRef.current.settings
      const ok = speakPetText(text, { rate: s.ttsRate, pitch: s.ttsPitch, turnId })
      if (!ok) {
        showToast('這個瀏覽器暫時無法朗讀語音')
      }
    },
    [showToast]
  )

  const handleUpdateSettings = useCallback((patch: Partial<PetSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }))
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
    setState((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== id),
    }))
  }, [])

  const handleExportBackup = useCallback(() => {
    const json = exportPetBackupJson(stateRef.current)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `aibo-pet-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    showToast('已下載 Aibo 備份檔（不含 API Key）')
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
  const likedTurns = useMemo(
    () => state.turns.filter((t) => t.role === 'assistant' && t.liked && !t.isError),
    [state.turns]
  )

  return (
    <div className="pet-shell">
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
            onClick={() => setCompanionOpen(true)}
            aria-label="開啟小窩陪伴"
          >
            <Sparkles size={15} />
            <span className="btn-label">陪伴</span>
          </button>

          <button
            type="button"
            className="icon-pill-btn"
            onClick={() => setNotebookOpen(true)}
            aria-label="開啟小本本與小手帳"
          >
            <BookHeart size={15} />
            <span className="btn-label">小本本</span>
            {state.memories.length > 0 && (
              <span className="badge-count">{state.memories.length}</span>
            )}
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

      <main className="room-layout">
        <PetStage
          pet={state.pet}
          live2dEnabled={state.settings.live2dEnabled}
          weather={state.weather}
          pomoRunning={pomoRunning}
          pomoSecondsLeft={pomoSecondsLeft}
          whisper={whisper}
          compactMobile={compactMobile}
          onToggleCompactMobile={() => setCompactMobile((v) => !v)}
          onPetTap={handlePetTap}
          onGiveSnack={handleGiveSnack}
          onOpenCompanion={() => setCompanionOpen(true)}
        />

        <ChatRoom
          pet={state.pet}
          turns={state.turns}
          isReplying={isReplying}
          isSearching={isSearching}
          hasApiKey={hasKey}
          ttsEnabled={state.settings.ttsEnabled}
          speakingTurnId={speakingTurnId}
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
        open={companionOpen}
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
        activeSound={activeSound}
        soundVolume={soundVolume}
        onChangeSound={handleChangeSound}
        onChangeSoundVolume={handleChangeSoundVolume}
        onGomokuReact={handleGomokuReact}
        onGomokuComplete={handleGomokuComplete}
      />

      <NotebookDrawer
        open={notebookOpen}
        pet={state.pet}
        memories={state.memories}
        diary={state.diary}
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
      />

      <SettingsModal
        open={settingsOpen}
        settings={state.settings}
        pet={state.pet}
        memories={state.memories}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        onClearChat={handleClearChat}
        onResetAll={handleResetAll}
      />

      {toast && (
        <div className="toast-bar" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
