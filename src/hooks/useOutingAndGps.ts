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
  cancelTripReturnNotification,
  exportPostcardImageNativeOrWeb,
  scheduleTripReturnNotification,
} from '../services/backgroundBridge'
import { getBondStage } from '../services/bondStages'
import { getDateKeyForTimestamp, updateDailyLogMap } from '../services/diaryService'
import {
  fetchCurrentCoords,
  fetchNearbyRealPois,
  formatDistanceLabel,
  pickRealPoiForTrip,
} from '../services/gpsRoamingService'
import { hapticLight, hapticSuccess } from '../services/nativeBridge'
import {
  buildActiveTrip,
  buildRealGpsTrip,
  completeSoloTrip,
  createPhotoOutingPostcard,
} from '../services/outingService'
import type { ActiveTrip, ChatImage, PetAppState, PostcardItem, SnackId } from '../types/pet'

interface UseOutingAndGpsParams {
  activeTrip: ActiveTrip | null
  stateRef: MutableRefObject<PetAppState>
  setState: Dispatch<SetStateAction<PetAppState>>
  hydratedFromIdb: boolean
  showWhisper: (text: string) => void
  showToast: (text: string) => void
  triggerLevelUpCelebration: (petName: string, stageTitle: string) => void
  onPhotoOutingComplete?: () => void
}

/**
 * Manages solo backpack outings, real-world GPS OSM Overpass roaming,
 * Polaroid photo postcards, souvenir collection, and return countdowns.
 */
export function useOutingAndGps({
  activeTrip,
  stateRef,
  setState,
  hydratedFromIdb,
  showWhisper,
  showToast,
  triggerLevelUpCelebration,
  onPhotoOutingComplete,
}: UseOutingAndGpsParams) {
  const [isCreatingPostcard, setIsCreatingPostcard] = useState(false)
  const [isStartingTrip, setIsStartingTrip] = useState(false)
  const [nearbyScanInfo, setNearbyScanInfo] = useState('')
  const [arrivalPostcard, setArrivalPostcard] = useState<PostcardItem | null>(null)
  const [tripSecondsLeft, setTripSecondsLeft] = useState(0)
  const tripCompleteLockRef = useRef(false)
  const tripActionLockRef = useRef(false)
  const postcardLockRef = useRef(false)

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
          const beforeStage = getBondStage(prev.pet.bond)
          const nextBond = prev.pet.bond + 3
          const afterStage = getBondStage(nextBond)
          const leveledUp = afterStage.level > beforeStage.level
          if (leveledUp) {
            triggerLevelUpCelebration(prev.pet.name, afterStage.title)
          }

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
              bond: nextBond,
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
              ...(leveledUp ? { stageUpTo: afterStage.level as 2 | 3 | 4 } : {}),
            })),
          }
        })
        setArrivalPostcard(result.postcard)
      } finally {
        tripCompleteLockRef.current = false
      }
    },
    [setState, showToast, showWhisper, stateRef, triggerLevelUpCelebration]
  )

  // Track solo-trip return countdown and auto-complete upon arrival
  useEffect(() => {
    if (!hydratedFromIdb || !activeTrip) return

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((activeTrip.returnAt - Date.now()) / 1000))
      setTripSecondsLeft(remaining)
      if (remaining <= 0) {
        void finishActiveTrip(false)
      }
    }
    tick()
    const id = window.setInterval(tick, 1000)
    return () => window.clearInterval(id)
  }, [hydratedFromIdb, activeTrip, finishActiveTrip])

  const handleScanNearbyPois = useCallback(
    async (radiusMeters: number) => {
      if (tripActionLockRef.current) return
      tripActionLockRef.current = true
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
        tripActionLockRef.current = false
        setIsStartingTrip(false)
      }
    },
    [showToast, stateRef]
  )

  const handleStartSoloTrip = useCallback(
    async (opts: {
      snackId: SnackId
      durationMin: number
      useGps: boolean
      radiusMeters: number
    }) => {
      if (tripActionLockRef.current) return
      tripActionLockRef.current = true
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
        tripActionLockRef.current = false
        setIsStartingTrip(false)
      }
    },
    [setState, showToast, showWhisper, stateRef]
  )

  const handleCreatePhotoOuting = useCallback(
    async (image: ChatImage, placeLabel: string) => {
      if (postcardLockRef.current) return
      postcardLockRef.current = true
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
        setState((prev) => {
          const beforeStage = getBondStage(prev.pet.bond)
          const nextBond = prev.pet.bond + 3
          const afterStage = getBondStage(nextBond)
          const leveledUp = afterStage.level > beforeStage.level
          if (leveledUp) {
            triggerLevelUpCelebration(prev.pet.name, afterStage.title)
          }
          return {
            ...prev,
            pet: {
              ...prev.pet,
              bond: nextBond,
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
              ...(leveledUp ? { stageUpTo: afterStage.level as 2 | 3 | 4 } : {}),
            })),
          }
        })
        onPhotoOutingComplete?.()
        setArrivalPostcard(result.postcard)
      } finally {
        postcardLockRef.current = false
        setIsCreatingPostcard(false)
      }
    },
    [
      onPhotoOutingComplete,
      setState,
      showToast,
      showWhisper,
      stateRef,
      triggerLevelUpCelebration,
    ]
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

  const handleDeletePostcard = useCallback(
    (id: string) => {
      setState((prev) => ({
        ...prev,
        outing: {
          ...prev.outing,
          postcards: prev.outing.postcards.filter((c) => c.id !== id),
        },
      }))
    },
    [setState]
  )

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
  }, [setState])

  return {
    isCreatingPostcard,
    isStartingTrip,
    nearbyScanInfo,
    arrivalPostcard,
    setArrivalPostcard,
    tripSecondsLeft,
    finishActiveTrip,
    handleScanNearbyPois,
    handleStartSoloTrip,
    handleCreatePhotoOuting,
    handleSavePostcard,
    handleDeletePostcard,
    handleMarkPostcardsRead,
  }
}
