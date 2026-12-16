import { startTransition, useCallback, useEffect, useMemo, useState } from 'react'
import { AppOverlays } from './components/app/AppOverlays'
import { AppSecondaryPanels } from './components/app/AppSecondaryPanels'
import { BottomDock, type MainAppTab } from './components/BottomDock'
import { ChatRoom } from './components/ChatRoom'
import type { CareTab } from './components/CompanionDrawer'
import type { NotebookTab } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { hasConfiguredKey } from './config/models'
import { useAppCallbacks } from './hooks/useAppCallbacks'
import { useAppDerived } from './hooks/useAppDerived'
import { useAppUpdater } from './hooks/useAppUpdater'
import { useDiary } from './hooks/useDiary'
import { useNativeSync } from './hooks/useNativeSync'
import { useOutingAndGps } from './hooks/useOutingAndGps'
import { usePetChat } from './hooks/usePetChat'
import { usePetStore } from './hooks/usePetStore'
import { useSleepAndCare } from './hooks/useSleepAndCare'
import { useWarmUpPanels } from './lazyPanels'
import { isNativeAndroid } from './services/nativeBridge'
import { evaluateProactiveEmergence } from './services/resonanceField'

export default function App() {
  // visualTab updates synchronously for 0ms BottomDock pill animation;
  // activeTab switches inside startTransition so heavy panels never block the tap frame.
  const [visualTab, setVisualTab] = useState<MainAppTab>('home')
  const [activeTab, setActiveTab] = useState<MainAppTab>('home')
  const [lifeTab, setLifeTab] = useState<CareTab>('outing')
  const [journalTab, setJournalTab] = useState<NotebookTab>('diary')
  const [settingsOpen, setSettingsOpen] = useState(false)

  const isNative = isNativeAndroid()
  const updater = useAppUpdater()
  const store = usePetStore()
  const { state, setState, stateRef, hydratedFromIdb, showToast, showWhisper } = store

  useNativeSync({
    state,
    stateRef,
    setState,
    hydratedFromIdb,
    isNative,
    showToast,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
  })

  const diary = useDiary({
    stateRef,
    setState,
    hydratedFromIdb,
    showToast,
  })

  const switchMainTab = useCallback((next: MainAppTab) => {
    setVisualTab(next)
    startTransition(() => {
      setActiveTab(next)
    })
  }, [])

  const goHome = useCallback(() => {
    switchMainTab('home')
  }, [switchMainTab])

  const goChat = useCallback(() => {
    switchMainTab('chat')
  }, [switchMainTab])

  const openSettings = useCallback(() => {
    setSettingsOpen(true)
  }, [])

  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
  }, [])

  const outing = useOutingAndGps({
    activeTrip: state.outing.activeTrip,
    stateRef,
    setState,
    hydratedFromIdb,
    showWhisper,
    showToast,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
    onPhotoOutingComplete: goHome,
  })

  const care = useSleepAndCare({
    initialFocusPresetMin: state.pomodoro.focusPresetMin,
    stateRef,
    setState,
    hydratedFromIdb,
    isNative,
    companionOpen: activeTab === 'life',
    showWhisper,
    showToast,
    applyBondGain: store.applyBondGain,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
    onBedtimeAutoDiary: () => void diary.runAutoDiaryIfNeeded('bedtime'),
    onSleepConsolidate: () => void store.handleConsolidateMemories(false),
  })

  const chat = usePetChat({
    stateRef,
    setState,
    showToast,
    applyBondGain: store.applyBondGain,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
    voiceContextTurns: store.voiceContextTurns,
    toolHandlers: {
      onLogWater: care.handleLogWater,
      onStartPomodoro: care.handleStartPomodoroQuick,
      onAddWish: store.handleAddWish,
      onCompleteWish: store.handleToggleWishDone,
      onAddReminderLoop: store.handleAddReminderLoop,
    },
    undoHandlers: {
      onUndoWater: care.handleUndoWater,
      onDeleteWish: store.handleDeleteWish,
      onToggleWishDone: store.handleToggleWishDone,
      onResetPomodoro: care.handleResetPomo,
      onDeleteMemory: store.handleDeleteMemory,
    },
  })

  useWarmUpPanels() // idle-time preload of the lazy panel chunks
  // Sync Pomodoro timer preset once IndexedDB finishes hydrating
  const { syncPomoPreset } = care
  useEffect(() => {
    if (!hydratedFromIdb) return
    syncPomoPreset(stateRef.current.pomodoro.focusPresetMin)
  }, [hydratedFromIdb, stateRef, syncPomoPreset])

  const { tryProactiveOpener } = chat
  useEffect(() => {
    if (!hydratedFromIdb || activeTab !== 'chat') return
    const timer = window.setTimeout(() => {
      void tryProactiveOpener(false)
    }, 450)
    return () => window.clearTimeout(timer)
  }, [hydratedFromIdb, activeTab, tryProactiveOpener])

  const handleTriggerProactiveChat = useCallback(() => {
    goChat()
    window.setTimeout(() => {
      void tryProactiveOpener(true)
    }, 220)
  }, [goChat, tryProactiveOpener])

  const hasKey = hasConfiguredKey(state.settings)
  const isHomeVisible = activeTab === 'home'
  const isDevMode = Boolean(state.settings.developerMode)
  const { unreadDiaryCount, unreadPostcardCount, totalUnreadJournal, likedTurns, lastChatSnippet } =
    useAppDerived({
      diary: state.diary,
      outing: state.outing,
      turns: store.voiceContextTurns,
    })
  const homeResonanceWhisper = useMemo(() => {
    if (!isHomeVisible || store.whisper) return ''
    const res = evaluateProactiveEmergence({ state })
    return res.shouldFire ? res.homeWhisper : ''
  }, [isHomeVisible, store.whisper, state])
  const effectiveHomeWhisper = store.whisper || homeResonanceWhisper

  const openLifeSection = useCallback((section?: CareTab) => {
    setVisualTab('life')
    startTransition(() => {
      if (section) setLifeTab(section)
      setActiveTab('life')
    })
  }, [])

  const openOutingSection = useCallback(() => {
    openLifeSection('outing')
  }, [openLifeSection])

  const { handleMarkPostcardsRead } = outing
  const { handleMarkDiariesRead } = diary
  const openJournalSection = useCallback(
    (section?: NotebookTab) => {
      const target: NotebookTab =
        section ?? (unreadPostcardCount > 0 ? 'album' : unreadDiaryCount > 0 ? 'diary' : journalTab)
      setVisualTab('journal')
      startTransition(() => {
        setJournalTab(target)
        setActiveTab('journal')
      })
      // Defer unread-to-read state mutation so frame 1 of tab transition never triggers IDB writes
      if (target === 'album' && unreadPostcardCount > 0) {
        window.setTimeout(handleMarkPostcardsRead, 360)
      }
      if (target === 'diary' && unreadDiaryCount > 0) {
        window.setTimeout(handleMarkDiariesRead, 360)
      }
    },
    [
      handleMarkDiariesRead,
      handleMarkPostcardsRead,
      journalTab,
      unreadDiaryCount,
      unreadPostcardCount,
    ]
  )

  const openDiarySection = useCallback(() => {
    openJournalSection('diary')
  }, [openJournalSection])

  const openAlbumSection = useCallback(() => {
    openJournalSection('album')
  }, [openJournalSection])

  const handleSelectMainTab = useCallback(
    (tab: MainAppTab) => {
      if (tab === 'journal') {
        openJournalSection()
        return
      }
      switchMainTab(tab)
    },
    [openJournalSection, switchMainTab]
  )

  // Stable callbacks to maximize React.memo hits across all 4 main views
  const callbacks = useAppCallbacks({ store, chat, care, outing, diary, switchMainTab })

  return (
    <div className={`app-shell-v2 tab-${activeTab}`}>
      <main className="app-stage-viewport">
        {/* Keep-Alive Home Room Layer: Live2D mounts ONCE & pauses ticker when hidden (0ms return!) */}
        <div
          className={`home-layer-persistent ${isHomeVisible ? 'is-visible' : 'is-hidden'}`}
          aria-hidden={!isHomeVisible}
        >
          <PetStage
            isVisible={isHomeVisible}
            pet={state.pet}
            live2dEnabled={state.settings.live2dEnabled}
            weather={state.weather}
            pomoRunning={care.pomoRunning}
            pomoSecondsLeft={isHomeVisible ? care.pomoSecondsLeft : 0}
            activeTrip={state.outing.activeTrip}
            tripSecondsLeft={isHomeVisible ? outing.tripSecondsLeft : 0}
            whisper={isHomeVisible ? effectiveHomeWhisper : ''}
            lastChatSnippet={lastChatSnippet}
            levelUpPulse={store.levelUpPulse}
            hasApiKey={hasKey}
            onPetTap={care.handlePetTap}
            onGiveSnack={care.handleGiveSnack}
            onOpenLife={openLifeSection}
            onOpenChat={goChat}
            onOpenSettings={openSettings}
            onRecallTrip={callbacks.onRecallTrip}
          />
        </div>

        {activeTab === 'chat' && (
          <div key="view-chat" className="app-view-frame">
            <ChatRoom
              pet={state.pet}
              turns={state.turns}
              archives={state.chatArchives}
              activeTrip={state.outing.activeTrip}
              isReplying={chat.isReplying}
              isSearching={chat.isSearching}
              hasApiKey={hasKey}
              ttsEnabled={state.settings.ttsEnabled}
              developerMode={isDevMode}
              olderTurnsCount={store.olderTurnsCount}
              isLoadingOlderTurns={store.isLoadingOlderTurns}
              speakingTurnId={chat.speakingTurnId}
              onSend={callbacks.onSendChat}
              onLoadOlderTurns={callbacks.onLoadOlderTurns}
              onLoadAllTurnsForSearch={callbacks.onLoadAllTurnsForSearch}
              onSpeakTurn={chat.handleSpeakTurn}
              onStopSpeech={chat.stopPetSpeech}
              onToggleLikeTurn={chat.handleToggleLikeTurn}
              onToggleFixTurn={chat.handleToggleFixTurn}
              onUndoToolChip={chat.handleUndoToolChip}
              onShowToast={showToast}
              onArchiveOldTurns={callbacks.onArchiveOldTurns}
              onBackHome={goHome}
              onOpenSettings={openSettings}
              onQuickWater={callbacks.onQuickWater}
              onQuickSleep={care.handleStartSleep}
              onOpenOuting={openOutingSection}
              onOpenDiary={openDiarySection}
            />
          </div>
        )}

        <AppSecondaryPanels
          activeTab={activeTab}
          lifeTab={lifeTab}
          onChangeLifeTab={setLifeTab}
          journalTab={journalTab}
          onChangeJournalTab={setJournalTab}
          hasKey={hasKey}
          isNative={isNative}
          isDevMode={isDevMode}
          store={store}
          care={care}
          outing={outing}
          diary={diary}
          chat={chat}
          callbacks={callbacks}
          unreadDiaryCount={unreadDiaryCount}
          unreadPostcardCount={unreadPostcardCount}
          likedTurns={likedTurns}
          onOpenSettings={openSettings}
          onGoHome={goHome}
          onOpenAlbumSection={openAlbumSection}
          onOpenOutingSection={openOutingSection}
          onTriggerProactiveChat={handleTriggerProactiveChat}
        />
      </main>

      <BottomDock
        activeTab={visualTab}
        petName={state.pet.name}
        unreadJournalCount={totalUnreadJournal}
        hasActiveActivity={care.pomoRunning || Boolean(state.outing.activeTrip)}
        onSelectTab={handleSelectMainTab}
        onOpenSettings={openSettings}
      />

      <AppOverlays
        updater={updater}
        store={store}
        care={care}
        outing={outing}
        settingsOpen={settingsOpen}
        onCloseSettings={closeSettings}
      />
    </div>
  )
}
