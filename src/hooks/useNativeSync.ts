import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useEffect,
  useRef,
} from 'react'
import { GEMINI_BASE_URL, getActiveModelId } from '../config/models'
import {
  consumePendingOverlayInteractions,
  syncNativePetConfig,
} from '../services/backgroundBridge'
import { applyCappedBondProgress } from '../services/bondProgression'
import { getBondStage } from '../services/bondStages'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { scheduleDailyPetNotifications, syncNativeStatusBar } from '../services/nativeBridge'
import { evaluateProactiveEmergence } from '../services/resonanceField'
import { getMinimalSleepHint } from '../services/sleepService'
import { getMinimalWeatherHint } from '../services/weatherService'
import type { PetAppState } from '../types/pet'

interface UseNativeSyncParams {
  state: PetAppState
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  hydratedFromIdb: boolean
  isNative: boolean
  showToast: (text: string) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
}

/**
 * Synchronizes document theme / Android status bar, native SharedPreferences config,
 * 4-stage daily notification schedules, and pending Floating Desktop Pet overlay interactions.
 */
export function useNativeSync({
  state,
  stateRef,
  setState,
  hydratedFromIdb,
  isNative,
  showToast,
  triggerLevelUpCelebration,
}: UseNativeSyncParams) {
  const lastConfigSigRef = useRef('')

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

  const stage = getBondStage(state.pet.bond)
  const activeModel = getActiveModelId(state.settings)
  const activeApiKey =
    state.settings.provider === 'gemini'
      ? state.settings.geminiApiKey
      : state.settings.compatApiKey
  const activeBaseUrl =
    state.settings.provider === 'gemini' ? GEMINI_BASE_URL : state.settings.compatBaseUrl
  const weatherHint = getMinimalWeatherHint(state.weather, '天氣')
  const sleepHint = getMinimalSleepHint(state.sleep, '睡覺')
  const resonanceTopic = evaluateProactiveEmergence({ state, force: true }).nativeSeedText

  // Debounced & deduplicated sync into Android SharedPreferences for Overlay & Background AI Worker
  useEffect(() => {
    if (!hydratedFromIdb || !isNative) return
    const payload = {
      petName: state.pet.name,
      ownerName: state.pet.ownerName,
      bondStage: stage.id,
      bondLevel: stage.level,
      provider: state.settings.provider,
      apiKey: activeApiKey,
      model: activeModel,
      baseUrl: activeBaseUrl,
      weatherHint,
      sleepHint,
      resonanceTopic,
    }
    const sig = JSON.stringify(payload)
    if (sig === lastConfigSigRef.current) return

    const timer = window.setTimeout(() => {
      lastConfigSigRef.current = sig
      void syncNativePetConfig(payload)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [
    hydratedFromIdb,
    isNative,
    state.pet.name,
    state.pet.ownerName,
    stage.id,
    stage.level,
    state.settings.provider,
    activeApiKey,
    activeModel,
    activeBaseUrl,
    weatherHint,
    sleepHint,
    resonanceTopic,
  ])

  // Re-schedule 4-stage gentle notifications only when stage level, name, rhythm, or toggle changes
  useEffect(() => {
    if (!hydratedFromIdb || !isNative || !state.settings.notificationsEnabled) return
    void scheduleDailyPetNotifications(
      state.pet.name,
      stateRef.current.pet.bond,
      state.settings.lifeRhythm,
      state.settings.shiftDutyState
    )
  }, [
    hydratedFromIdb,
    isNative,
    state.settings.notificationsEnabled,
    state.settings.lifeRhythm,
    state.settings.shiftDutyState,
    state.pet.name,
    stage.level,
    stateRef,
  ])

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
        const nowMs = Date.now()
        const bondRes = applyCappedBondProgress({
          pet: prev.pet,
          dailyLogs: prev.dailyLogs,
          rawDelta: bondGain,
          nowMs,
        })
        if (bondRes.leveledUp) {
          triggerLevelUpCelebration(prev.pet.name, bondRes.afterRank.title)
        }
        const todayKey = getDateKeyForTimestamp(nowMs)
        return {
          ...prev,
          pet: {
            ...prev.pet,
            bond: bondRes.nextBond,
            totalPets: prev.pet.totalPets + pending.petCount,
            totalSnacks: prev.pet.totalSnacks + pending.snackCount,
            pendingTouchHint: `對方剛剛${hintParts.join('、')}`,
            lastInteractionAt: nowMs,
          },
          dailyLogs: updateDailyLogMap(bondRes.nextDailyLogs, todayKey, (cur) => ({
            ...cur,
            overlayPetsToday: cur.overlayPetsToday + pending.petCount,
            overlaySnacksToday: cur.overlaySnacksToday + pending.snackCount,
          })),
        }
      })
      showToast('✨ 已同步剛剛桌面的互動')
    }
    void syncOverlay()
    const onVis = () => {
      if (document.visibilityState === 'visible') void syncOverlay()
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [hydratedFromIdb, isNative, setState, showToast, triggerLevelUpCelebration])
}
