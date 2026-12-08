import { startTransition, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { ArrivalPostcardLightbox } from './components/app/ArrivalPostcardLightbox'
import { ToastBar } from './components/app/ToastBar'
import { UpdateBanner } from './components/app/UpdateBanner'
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
import {
  CompanionDrawer,
  NotebookDrawer,
  SettingsModal,
  SleepSanctuary,
  useWarmUpPanels,
} from './lazyPanels'
import { isNativeAndroid } from './services/nativeBridge'
import { evaluateProactiveEmergence } from './services/resonanceField'
import { canEmbedWithGemini } from './services/vectorMemory'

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
  const {
    onSendChat,
    onQuickWater,
    onRecallTrip,
    onRefreshWeatherGps,
    onSelectCity,
    onSyncHealthSleep,
    onDiscussInChat,
    onUpdateOwnerName,
    onUpdatePetName,
    onBackfillVectors,
    onConsolidateMemories,
    onOrganizeMemories,
    onRebuildMathMemories,
    onArchiveOldTurns,
    onLoadOlderTurns,
    onLoadAllTurnsForSearch,
    onExportMarkdown,
    onCopyText,
    onWriteDiary,
    onSavePostcard,
  } = useAppCallbacks({ store, chat, care, outing, diary, switchMainTab })

  return (
    <div className={`app-shell-v2 tab-${activeTab}`}>
      <UpdateBanner updater={updater} showToast={showToast} />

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
            onRecallTrip={onRecallTrip}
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
              onSend={onSendChat}
              onLoadOlderTurns={onLoadOlderTurns}
              onLoadAllTurnsForSearch={onLoadAllTurnsForSearch}
              onSpeakTurn={chat.handleSpeakTurn}
              onStopSpeech={chat.stopPetSpeech}
              onToggleLikeTurn={chat.handleToggleLikeTurn}
              onToggleFixTurn={chat.handleToggleFixTurn}
              onUndoToolChip={chat.handleUndoToolChip}
              onShowToast={showToast}
              onArchiveOldTurns={onArchiveOldTurns}
              onBackHome={goHome}
              onOpenSettings={openSettings}
              onQuickWater={onQuickWater}
              onQuickSleep={care.handleStartSleep}
              onOpenOuting={openOutingSection}
              onOpenDiary={openDiarySection}
            />
          </div>
        )}

        {activeTab === 'life' && (
          <div key="view-life" className="app-view-frame">
            <Suspense fallback={null}>
              <CompanionDrawer
                open
                activeTab={lifeTab}
                onChangeTab={setLifeTab}
                hasApiKey={hasKey}
                onOpenSettings={openSettings}
                onClose={goHome}
                petName={state.pet.name}
                bond={state.pet.bond}
                weather={state.weather}
                isRefreshingWeather={care.isRefreshingWeather}
                onRefreshWeatherGps={onRefreshWeatherGps}
                onSelectCity={onSelectCity}
                onChangeAccessoryMode={care.handleChangeAccessoryMode}
                hydration={state.hydration}
                onLogWater={care.handleLogWater}
                onUndoWater={care.handleUndoWater}
                onChangeWaterGoal={care.handleChangeWaterGoal}
                pomodoro={state.pomodoro}
                pomoRunning={care.pomoRunning}
                pomoPhase={care.pomoPhase}
                pomoTaskLabel={care.pomoTaskLabel}
                pomoSecondsLeft={care.pomoSecondsLeft}
                onChangePomoTaskLabel={care.setPomoTaskLabel}
                onStartPausePomo={care.handleStartPausePomo}
                onResetPomo={care.handleResetPomo}
                onEarlyCompletePomo={care.handleEarlyCompletePomo}
                onTogglePomoPhase={care.handleTogglePomoPhase}
                onSelectPomoMinutes={care.handleSelectPomoMinutes}
                onSelectBreakMinutes={care.handleSelectBreakMinutes}
                sleep={state.sleep}
                hcStatus={care.hcStatus}
                onStartSleep={care.handleStartSleep}
                onAddManualSleep={care.handleAddManualSleep}
                onDeleteSleepSession={care.handleDeleteSleepSession}
                isNativeAndroid={isNative}
                isSyncingHealth={care.isSyncingHealth}
                onSyncHealthSleep={onSyncHealthSleep}
                onOpenHealthSettings={care.handleOpenHealthSettings}
                activeSound={care.activeSound}
                soundVolume={care.soundVolume}
                onChangeSound={care.handleChangeSound}
                onChangeSoundVolume={care.handleChangeSoundVolume}
                gomokuStats={state.gomokuStats}
                chessStats={state.chessStats}
                onGomokuReact={care.handleGomokuReact}
                onGomokuComplete={care.handleGomokuComplete}
                onChessComplete={care.handleChessComplete}
                onDiscussInChat={onDiscussInChat}
                activeTrip={state.outing.activeTrip}
                tripSecondsLeft={outing.tripSecondsLeft}
                visitedSpotCount={state.outing.visitedSpotIds.length}
                souvenirCount={state.outing.souvenirs.length}
                isCreatingPostcard={outing.isCreatingPostcard}
                isStartingTrip={outing.isStartingTrip}
                nearbyScanInfo={outing.nearbyScanInfo}
                onCreatePhotoOuting={outing.handleCreatePhotoOuting}
                onStartSoloTrip={outing.handleStartSoloTrip}
                onScanNearbyPois={outing.handleScanNearbyPois}
                onRecallTrip={onRecallTrip}
                onOpenAlbum={openAlbumSection}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'journal' && (
          <div key="view-journal" className="app-view-frame">
            <Suspense fallback={null}>
              <NotebookDrawer
                open
                activeTab={journalTab}
                onChangeTab={setJournalTab}
                hasApiKey={hasKey}
                developerMode={isDevMode}
                onOpenSettings={openSettings}
                appState={state}
                pet={state.pet}
                memories={state.memories}
                diary={state.diary}
                unreadDiaryCount={unreadDiaryCount}
                autoDiaryEnabled={state.settings.autoDiaryEnabled}
                postcards={state.outing.postcards}
                souvenirs={state.outing.souvenirs}
                unreadPostcardCount={unreadPostcardCount}
                wishlist={state.wishlist}
                likedTurns={likedTurns}
                isWritingDiary={diary.isWritingDiary}
                isBackfillingVectors={store.isBackfillingVectors}
                isConsolidatingMemories={store.isConsolidatingMemories}
                canUseVectorEmbed={canEmbedWithGemini(state.settings)}
                onClose={goHome}
                onUpdateOwnerName={onUpdateOwnerName}
                onUpdatePetName={onUpdatePetName}
                onAddMemory={store.handleAddMemory}
                onDeleteMemory={store.handleDeleteMemory}
                onToggleMemoryTier={store.handleToggleMemoryTier}
                onBackfillVectors={onBackfillVectors}
                onConsolidateMemories={onConsolidateMemories}
                onOrganizeMemories={onOrganizeMemories}
                onRebuildMathMemories={onRebuildMathMemories}
                onTriggerProactiveChat={handleTriggerProactiveChat}
                onExportMarkdown={onExportMarkdown}
                onCopyText={onCopyText}
                onAddWish={store.handleAddWish}
                onToggleWishDone={store.handleToggleWishDone}
                onDeleteWish={store.handleDeleteWish}
                onToggleLikeTurn={chat.handleToggleLikeTurn}
                onWriteDiary={onWriteDiary}
                onDeleteDiary={diary.handleDeleteDiary}
                onReplyDiary={diary.handleReplyDiary}
                onMarkDiariesRead={diary.handleMarkDiariesRead}
                onMarkPostcardsRead={outing.handleMarkPostcardsRead}
                onSavePostcard={onSavePostcard}
                onDeletePostcard={outing.handleDeletePostcard}
                onOpenOuting={openOutingSection}
              />
            </Suspense>
          </div>
        )}
      </main>

      <BottomDock
        activeTab={visualTab}
        petName={state.pet.name}
        unreadJournalCount={totalUnreadJournal}
        hasActiveActivity={care.pomoRunning || Boolean(state.outing.activeTrip)}
        onSelectTab={handleSelectMainTab}
        onOpenSettings={openSettings}
      />

      {state.sleep.isSleeping && state.sleep.sleepStartedAt && (
        <Suspense fallback={null}>
          <SleepSanctuary
            petName={state.pet.name}
            bond={state.pet.bond}
            sleepStartedAt={state.sleep.sleepStartedAt}
            activeSound={care.activeSound}
            soundVolume={care.soundVolume}
            onChangeSound={care.handleChangeSound}
            onChangeSoundVolume={care.handleChangeSoundVolume}
            onWakeUp={care.handleWakeUp}
          />
        </Suspense>
      )}

      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            settings={state.settings}
            pet={state.pet}
            memories={state.memories}
            onClose={closeSettings}
            onUpdateSettings={store.handleUpdateSettings}
            onExportBackup={() => void store.handleExportBackup()}
            onExportTraining={() => void store.handleExportTrainingData()}
            onImportBackup={(raw) => {
              void store.handleImportBackup(raw, closeSettings)
            }}
            onClearChat={() => {
              void store.handleClearChat(closeSettings)
            }}
            onResetAll={() => {
              void store.handleResetAll((fresh) => {
                syncPomoPreset(fresh.pomodoro.focusPresetMin)
                closeSettings()
              })
            }}
            onToast={showToast}
          />
        </Suspense>
      )}

      {outing.arrivalPostcard && (
        <ArrivalPostcardLightbox
          postcard={outing.arrivalPostcard}
          petName={state.pet.name}
          onMarkRead={outing.handleMarkPostcardsRead}
          onDismiss={() => outing.setArrivalPostcard(null)}
          onSave={outing.handleSavePostcard}
        />
      )}

      <ToastBar message={store.toast} />
    </div>
  )
}
