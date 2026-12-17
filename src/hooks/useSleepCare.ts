import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react'
import { applyCappedBondProgress } from '../services/bondProgression'
import {
  getHealthConnectStatus,
  type HealthConnectStatus,
  mergeSleepSessions,
  openHealthConnectApp,
  requestHealthConnectSleep,
  syncHealthConnectSleep,
  writeSleepToHealthConnect,
} from '../services/healthConnectBridge'
import { hapticSuccess } from '../services/nativeBridge'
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
import type { PetAppState, SoundscapeId } from '../types/pet'

interface UseSleepCareParams {
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  isNative: boolean
  companionOpen: boolean
  showWhisper: (text: string) => void
  showToast: (text: string) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
  onBedtimeAutoDiary: () => void
  onSleepConsolidate?: () => void
}

export function useSleepCare({
  stateRef,
  setState,
  isNative,
  companionOpen,
  showWhisper,
  showToast,
  triggerLevelUpCelebration,
  onBedtimeAutoDiary,
  onSleepConsolidate,
}: UseSleepCareParams) {
  const [isSyncingHealth, setIsSyncingHealth] = useState(false)
  const [hcStatus, setHcStatus] = useState<HealthConnectStatus | null>(null)
  const syncHealthLockRef = useRef(false)
  const lastAutoHcSyncAtRef = useRef(0)

  const [activeSound, setActiveSound] = useState<SoundscapeId>('off')
  const [soundVolume, setSoundVolume] = useState(0.35)
  const soundVolumeRef = useRef(0.35)

  useEffect(() => {
    return () => {
      petSleepAudio.stop()
    }
  }, [])

  useEffect(() => {
    if (!companionOpen || !isNative) return
    let cancelled = false
    void getHealthConnectStatus().then(async (status) => {
      if (cancelled) return
      setHcStatus(status)
      if (!status.granted || syncHealthLockRef.current) return
      const nowMs = Date.now()
      if (nowMs - lastAutoHcSyncAtRef.current < 30 * 60_000) return
      lastAutoHcSyncAtRef.current = nowMs
      try {
        const sessions = await syncHealthConnectSleep(7)
        if (cancelled || sessions.length === 0) return
        setState((prev) => ({
          ...prev,
          sleep: {
            ...prev.sleep,
            sessions: mergeSleepSessions(prev.sleep.sessions, sessions),
          },
        }))
      } catch {
        // silent background Health Connect refresh
      }
    })
    return () => {
      cancelled = true
    }
  }, [companionOpen, isNative, setState])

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
        trackingQuality: hasEstStages ? 'actigraphy' : 'duration_only',
        rhythmMode: snap.settings.lifeRhythm,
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
      } else {
        showToast(
          `☀️ 早安！本次陪睡時長 ${formatSleepDuration(session.durationMin)}（未測得床墊翻身，已誠實記錄為陪睡時長）`
        )
      }

      if (isNative) {
        void writeSleepToHealthConnect(startedAt, now, `與 ${snap.pet.name} 一起入睡`).then((ok) => {
          if (ok) {
            showToast(`🩺 已同步寫入 Android 健康連線（${formatSleepDuration(session.durationMin)}）`)
          }
        })
      }

      setState((prev) => {
        const bondRes = applyCappedBondProgress({
          pet: prev.pet,
          dailyLogs: prev.dailyLogs,
          rawDelta: 2,
          nowMs: now,
        })
        if (bondRes.leveledUp) triggerLevelUpCelebration(prev.pet.name, bondRes.afterRank.title)
        return {
          ...prev,
          sleep: {
            isSleeping: false,
            sleepStartedAt: null,
            sessions: mergeSleepSessions(prev.sleep.sessions, [session]),
          },
          pet: {
            ...prev.pet,
            bond: bondRes.nextBond,
            activeExpression: reaction.expression,
            pendingTouchHint: `對方剛睡了 ${formatSleepDuration(session.durationMin)} 醒來`,
            lastInteractionAt: now,
          },
          dailyLogs: bondRes.nextDailyLogs,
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
      const session = createSleepSession({
        startTimeMs: startMs,
        endTimeMs: endMs,
        source: 'manual',
        trackingQuality: 'duration_only',
        rhythmMode: stateRef.current.settings.lifeRhythm,
      })
      const reaction = getWakeupPetReaction(stateRef.current.pet.bond, session)
      showWhisper(reaction.text)
      showToast(`🌙 已補記昨晚睡眠 ${formatSleepDuration(session.durationMin)}`)
      setState((prev) => ({
        ...prev,
        sleep: { ...prev.sleep, sessions: mergeSleepSessions(prev.sleep.sessions, [session]) },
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
    isSyncingHealth,
    hcStatus,
    activeSound,
    soundVolume,
    handleStartSleep,
    handleWakeUp,
    handleSyncHealthSleep,
    handleOpenHealthSettings,
    handleAddManualSleep,
    handleDeleteSleepSession,
    handleChangeSound,
    handleChangeSoundVolume,
  }
}
