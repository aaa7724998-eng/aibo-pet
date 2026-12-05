import { Download, X } from 'lucide-react'
import { lazy, startTransition, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { BottomDock, type MainAppTab } from './components/BottomDock'
import { ChatRoom } from './components/ChatRoom'
import type { CareTab } from './components/CompanionDrawer'
import type { NotebookTab } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { hasConfiguredKey } from './config/models'
import { useAppUpdater } from './hooks/useAppUpdater'
import { useDiary } from './hooks/useDiary'
import { useNativeSync } from './hooks/useNativeSync'
import { useOutingAndGps } from './hooks/useOutingAndGps'
import { usePetChat } from './hooks/usePetChat'
import { usePetStore } from './hooks/usePetStore'
import { useSleepAndCare } from './hooks/useSleepAndCare'
import { getBondStage } from './services/bondStages'
import { isNativeAndroid } from './services/nativeBridge'
import { canEmbedWithGemini } from './services/vectorMemory'
import type { ChatImage, PostcardItem } from './types/pet'

// Heavy panels are split into their own chunks and warmed up when the browser is idle,
// so the first paint stays light while tab switches still feel instant.
const loadCompanionDrawer = () => import('./components/CompanionDrawer')
const loadNotebookDrawer = () => import('./components/NotebookDrawer')
const loadSettingsModal = () => import('./components/SettingsModal')
const loadSleepSanctuary = () => import('./components/SleepSanctuary')

const CompanionDrawer = lazy(() =>
  loadCompanionDrawer().then((m) => ({ default: m.CompanionDrawer }))
)
const NotebookDrawer = lazy(() =>
  loadNotebookDrawer().then((m) => ({ default: m.NotebookDrawer }))
)
const SettingsModal = lazy(() => loadSettingsModal().then((m) => ({ default: m.SettingsModal })))
const SleepSanctuary = lazy(() =>
  loadSleepSanctuary().then((m) => ({ default: m.SleepSanctuary }))
)

function warmUpPanels() {
  void loadCompanionDrawer()
  void loadNotebookDrawer()
  void loadSettingsModal()
  void loadSleepSanctuary()
}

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

  const chat = usePetChat({
    stateRef,
    setState,
    showToast,
    applyBondGain: store.applyBondGain,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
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
  })

  // Sync Pomodoro timer preset once IndexedDB finishes hydrating
  const { syncPomoPreset } = care
  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(warmUpPanels, { timeout: 4000 })
      return () => w.cancelIdleCallback?.(id)
    }
    const t = window.setTimeout(warmUpPanels, 1500)
    return () => window.clearTimeout(t)
  }, [])

  useEffect(() => {
    if (!hydratedFromIdb) return
    syncPomoPreset(stateRef.current.pomodoro.focusPresetMin)
  }, [hydratedFromIdb, stateRef, syncPomoPreset])

  const hasKey = hasConfiguredKey(state.settings)
  const unreadDiaryCount = useMemo(
    () => state.diary.filter((d) => d.read === false).length,
    [state.diary]
  )
  const unreadPostcardCount = useMemo(
    () => state.outing.postcards.filter((c) => c.read === false).length,
    [state.outing.postcards]
  )
  const totalUnreadJournal = unreadDiaryCount + unreadPostcardCount
  const likedTurns = useMemo(
    () => state.turns.filter((t) => t.role === 'assistant' && t.liked && !t.isError),
    [state.turns]
  )
  const lastChatSnippet = useMemo(() => {
    for (let i = state.turns.length - 1; i >= 0; i--) {
      const turn = state.turns[i]
      if (turn.role === 'assistant' && !turn.isError && turn.bubbles.length > 0) {
        return turn.bubbles[turn.bubbles.length - 1]
      }
    }
    return undefined
  }, [state.turns])

  const openLifeSection = useCallback(
    (section?: CareTab) => {
      setVisualTab('life')
      startTransition(() => {
        if (section) setLifeTab(section)
        setActiveTab('life')
      })
    },
    []
  )

  const openOutingSection = useCallback(() => {
    openLifeSection('outing')
  }, [openLifeSection])

  const { handleMarkPostcardsRead, finishActiveTrip, handleSavePostcard } = outing
  const { handleMarkDiariesRead, handleWriteDiary } = diary
  const { handleSend } = chat
  const { handleLogWater, handleRefreshWeatherGps, handleSelectCity, handleSyncHealthSleep } = care
  const { handleBackfillVectors, handleExportMarkdown, handleCopyText } = store

  const openJournalSection = useCallback(
    (section?: NotebookTab) => {
      const target: NotebookTab =
        section ??
        (unreadPostcardCount > 0 ? 'album' : unreadDiaryCount > 0 ? 'diary' : journalTab)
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
      setState((prev) => ({ ...prev, pet: { ...prev.pet, name: name || 'Aibo' } }))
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

  const isHomeVisible = activeTab === 'home'

  return (
    <div className={`app-shell-v2 tab-${activeTab}`}>
      {updater.updateInfo && !updater.dismissed && (
        <div className="update-banner" role="status">
          <span className="update-banner-text">
            ✨ 發現新版 Aibo {updater.updateInfo.latestVersionName}
          </span>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn-primary update-banner-btn"
              disabled={updater.downloading}
              onClick={() => {
                void updater.startUpdate().then((msg) => {
                  if (msg) showToast(msg)
                })
              }}
            >
              {updater.downloading ? `下載中 ${updater.downloadPct}%` : '立即更新'}
            </button>
            {!updater.downloading && (
              <button
                type="button"
                className="close-btn"
                style={{ width: 24, height: 24 }}
                onClick={updater.dismiss}
                aria-label="稍後提醒"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>
      )}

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
            whisper={isHomeVisible ? store.whisper : ''}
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
              activeTrip={state.outing.activeTrip}
              isReplying={chat.isReplying}
              isSearching={chat.isSearching}
              hasApiKey={hasKey}
              ttsEnabled={state.settings.ttsEnabled}
              speakingTurnId={chat.speakingTurnId}
              onSend={onSendChat}
              onSpeakTurn={chat.handleSpeakTurn}
              onStopSpeech={chat.stopPetSpeech}
              onToggleLikeTurn={chat.handleToggleLikeTurn}
              onToggleFixTurn={chat.handleToggleFixTurn}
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
                onOpenSettings={openSettings}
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
                canUseVectorEmbed={canEmbedWithGemini(state.settings)}
                onClose={goHome}
                onUpdateOwnerName={onUpdateOwnerName}
                onUpdatePetName={onUpdatePetName}
                onSetBond={onSetBond}
                onAddMemory={store.handleAddMemory}
                onDeleteMemory={store.handleDeleteMemory}
                onToggleMemoryTier={store.handleToggleMemoryTier}
                onBackfillVectors={onBackfillVectors}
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
            onImportBackup={(raw) => store.handleImportBackup(raw, closeSettings)}
            onClearChat={() => store.handleClearChat(closeSettings)}
            onResetAll={() =>
              store.handleResetAll((fresh) => {
                syncPomoPreset(fresh.pomodoro.focusPresetMin)
                closeSettings()
              })
            }
            onToast={showToast}
          />
        </Suspense>
      )}

      {outing.arrivalPostcard && (
        <div
          className="postcard-lightbox"
          onClick={() => {
            outing.handleMarkPostcardsRead()
            outing.setArrivalPostcard(null)
          }}
        >
          <div className="postcard-lightbox-card" onClick={(e) => e.stopPropagation()}>
            <div style={{ fontSize: 15, fontWeight: 700, textAlign: 'center', marginBottom: 8 }}>
              {outing.arrivalPostcard.kind === 'photo_outing'
                ? `📷 跟 ${state.pet.name} 一起看到了「${outing.arrivalPostcard.placeLabel}」`
                : `🎒 ${state.pet.name} 從「${outing.arrivalPostcard.placeLabel}」回來囉！`}
            </div>
            {outing.arrivalPostcard.imageDataUrl && (
              <img
                src={outing.arrivalPostcard.imageDataUrl}
                alt={outing.arrivalPostcard.placeLabel}
                className="postcard-lightbox-img"
              />
            )}
            {outing.arrivalPostcard.souvenir && (
              <div className="postcard-souvenir-banner">
                🎁 路邊帶回紀念品：{outing.arrivalPostcard.souvenir.emoji}{' '}
                {outing.arrivalPostcard.souvenir.name}
              </div>
            )}
            <div className="postcard-lightbox-actions">
              <button
                type="button"
                className="btn-primary"
                style={{
                  flex: 1,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
                onClick={() => void outing.handleSavePostcard(outing.arrivalPostcard!)}
              >
                <Download size={14} /> 儲存／分享
              </button>
              {typeof outing.arrivalPostcard.destLat === 'number' &&
                typeof outing.arrivalPostcard.destLon === 'number' && (
                  <a
                    href={`https://www.google.com/maps/search/?api=1&query=${outing.arrivalPostcard.destLat},${outing.arrivalPostcard.destLon}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary"
                    style={{
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                    }}
                  >
                    🗺️ 地圖
                  </a>
                )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  outing.handleMarkPostcardsRead()
                  outing.setArrivalPostcard(null)
                }}
              >
                收進相簿
              </button>
            </div>
          </div>
        </div>
      )}

      {store.toast && (
        <div className="toast-bar" role="status">
          {store.toast}
        </div>
      )}
    </div>
  )
}
