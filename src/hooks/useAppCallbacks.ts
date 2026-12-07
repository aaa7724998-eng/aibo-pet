import { useCallback } from 'react'
import type { MainAppTab } from '../components/BottomDock'
import { getBondStage } from '../services/bondStages'
import type { ChatImage, PostcardItem } from '../types/pet'
import type { useDiary } from './useDiary'
import type { useOutingAndGps } from './useOutingAndGps'
import type { usePetChat } from './usePetChat'
import type { usePetStore } from './usePetStore'
import type { useSleepAndCare } from './useSleepAndCare'

interface UseAppCallbacksArgs {
  store: ReturnType<typeof usePetStore>
  chat: ReturnType<typeof usePetChat>
  care: ReturnType<typeof useSleepAndCare>
  outing: ReturnType<typeof useOutingAndGps>
  diary: ReturnType<typeof useDiary>
  switchMainTab: (next: MainAppTab) => void
}

/**
 * Stable, void-returning wrappers around async handlers so memoized views
 * (ChatRoom / CompanionDrawer / NotebookDrawer) keep getting identical props.
 */
export function useAppCallbacks({
  store,
  chat,
  care,
  outing,
  diary,
  switchMainTab,
}: UseAppCallbacksArgs) {
  const { setState, showToast } = store
  const { finishActiveTrip, handleSavePostcard } = outing
  const { handleWriteDiary } = diary
  const { handleSend } = chat
  const { handleLogWater, handleRefreshWeatherGps, handleSelectCity, handleSyncHealthSleep } = care
  const { handleBackfillVectors, handleExportMarkdown, handleCopyText } = store

  const onSendChat = useCallback(
    (text: string, imgs: ChatImage[], search: boolean) => {
      void handleSend(text, imgs, search)
    },
    [handleSend]
  )

  const onQuickWater = useCallback(() => {
    handleLogWater(250, '一杯開水')
  }, [handleLogWater])

  const onRecallTrip = useCallback(() => {
    void finishActiveTrip(true)
  }, [finishActiveTrip])

  const onRefreshWeatherGps = useCallback(() => {
    void handleRefreshWeatherGps()
  }, [handleRefreshWeatherGps])

  const onSelectCity = useCallback(
    (city: string, coords?: { lat: number; lon: number }) => {
      void handleSelectCity(city, coords)
    },
    [handleSelectCity]
  )

  const onSyncHealthSleep = useCallback(() => {
    void handleSyncHealthSleep()
  }, [handleSyncHealthSleep])

  const onDiscussInChat = useCallback(
    (msg: string) => {
      switchMainTab('chat')
      void handleSend(msg, [], false)
    },
    [handleSend, switchMainTab]
  )

  const onUpdateOwnerName = useCallback(
    (ownerName: string) => {
      setState((prev) => ({ ...prev, pet: { ...prev.pet, ownerName } }))
    },
    [setState]
  )

  const onUpdatePetName = useCallback(
    (name: string) => {
      setState((prev) => ({
        ...prev,
        pet: { ...prev.pet, name: name || 'Aibo' },
      }))
    },
    [setState]
  )

  const onSetBond = useCallback(
    (bond: number) => {
      setState((prev) => ({ ...prev, pet: { ...prev.pet, bond } }))
      const nextStage = getBondStage(bond)
      showToast(`已切換到「Lv.${nextStage.level} ${nextStage.title}」體驗`)
    },
    [setState, showToast]
  )

  const onBackfillVectors = useCallback(() => {
    void handleBackfillVectors()
  }, [handleBackfillVectors])

  const onExportMarkdown = useCallback(
    (fn: string, md: string) => {
      void handleExportMarkdown(fn, md)
    },
    [handleExportMarkdown]
  )

  const onCopyText = useCallback(
    (txt: string, lbl: string) => {
      void handleCopyText(txt, lbl)
    },
    [handleCopyText]
  )

  const onWriteDiary = useCallback(() => {
    void handleWriteDiary()
  }, [handleWriteDiary])

  const onSavePostcard = useCallback(
    (card: PostcardItem) => {
      void handleSavePostcard(card)
    },
    [handleSavePostcard]
  )

  return {
    onSendChat,
    onQuickWater,
    onRecallTrip,
    onRefreshWeatherGps,
    onSelectCity,
    onSyncHealthSleep,
    onDiscussInChat,
    onUpdateOwnerName,
    onUpdatePetName,
    onSetBond,
    onBackfillVectors,
    onExportMarkdown,
    onCopyText,
    onWriteDiary,
    onSavePostcard,
  }
}
