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
  getWaterPetReaction,
  playWaterDropSfx,
  undoLastWaterIntake,
  updateWaterGoal,
} from '../services/companionCare'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import { fetchLiveWeather } from '../services/weatherService'
import type { ExpressionId, PetAppState, SnackId, WeatherState } from '../types/pet'
import type { PetPatchInput } from './usePetStore'
import { usePomodoroCare } from './usePomodoroCare'
import { useSleepCare } from './useSleepCare'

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
 * Manages tactile interactions (petting, snacks), weather, hydration, Gomoku + Chess callbacks,
 * and composes `usePomodoroCare` + `useSleepCare` into a unified companion care surface.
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
  const refreshWeatherLockRef = useRef(false)
  const petSeedRef = useRef(0)

  const pomo = usePomodoroCare({
    initialFocusPresetMin,
    stateRef,
    setState,
    showWhisper,
    showToast,
    triggerLevelUpCelebration,
  })

  const sleepCare = useSleepCare({
    stateRef,
    setState,
    isNative,
    companionOpen,
    showWhisper,
    showToast,
    triggerLevelUpCelebration,
    onBedtimeAutoDiary,
    onSleepConsolidate,
  })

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

  return {
    isRefreshingWeather,
    ...sleepCare,
    ...pomo,
    handlePetTap,
    handleGiveSnack,
    handleLogWater,
    handleUndoWater,
    handleChangeWaterGoal,
    handleGomokuReact,
    handleGomokuComplete,
    handleChessComplete,
    handleRefreshWeatherGps,
    handleSelectCity,
    handleChangeAccessoryMode,
  }
}
