import { BookHeart, Download, Settings, Sparkles, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { ChatRoom, type SheetSnap } from './components/ChatRoom'
import { CompanionDrawer, type CareTab } from './components/CompanionDrawer'
import { NotebookDrawer, type NotebookTab } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { SettingsModal } from './components/SettingsModal'
import { SleepSanctuary } from './components/SleepSanctuary'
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

export default function App() {
  const [notebookOpen, setNotebookOpen] = useState(false)
  const [notebookInitialTab, setNotebookInitialTab] = useState<NotebookTab>('memory')
  const [companionOpen, setCompanionOpen] = useState(false)
  const [companionInitialTab, setCompanionInitialTab] = useState<CareTab>('sleep')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('half')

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

  const outing = useOutingAndGps({
    activeTrip: state.outing.activeTrip,
    stateRef,
    setState,
    hydratedFromIdb,
    showWhisper,
    showToast,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
    onPhotoOutingComplete: () => setCompanionOpen(false),
  })

  const care = useSleepAndCare({
    initialFocusPresetMin: state.pomodoro.focusPresetMin,
    stateRef,
    setState,
    hydratedFromIdb,
    isNative,
    companionOpen,
    showWhisper,
    showToast,
    applyBondGain: store.applyBondGain,
    triggerLevelUpCelebration: store.triggerLevelUpCelebration,
    onBedtimeAutoDiary: () => void diary.runAutoDiaryIfNeeded('bedtime'),
  })

  // Sync Pomodoro timer preset once IndexedDB finishes hydrating
  const { syncPomoPreset } = care
  useEffect(() => {
    if (!hydratedFromIdb) return
    syncPomoPreset(stateRef.current.pomodoro.focusPresetMin)
  }, [hydratedFromIdb, stateRef, syncPomoPreset])

  const stage = getBondStage(state.pet.bond)
  const hasKey = hasConfiguredKey(state.settings)
  const anySheetOpen = notebookOpen || companionOpen || settingsOpen || Boolean(outing.arrivalPostcard)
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
                outing.handleMarkPostcardsRead()
              } else if (unreadDiaryCount > 0) {
                setNotebookInitialTab('diary')
                diary.handleMarkDiariesRead()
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
            {totalUnreadCollections > 0 && (
              <span className="unread-dot" aria-label="有未讀小手帳或明信片" />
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

      <main className={`room-layout snap-${sheetSnap}`}>
        <PetStage
          pet={state.pet}
          live2dEnabled={state.settings.live2dEnabled}
          weather={state.weather}
          pomoRunning={care.pomoRunning}
          pomoSecondsLeft={care.pomoSecondsLeft}
          activeTrip={state.outing.activeTrip}
          tripSecondsLeft={outing.tripSecondsLeft}
          whisper={store.whisper}
          sheetSnap={sheetSnap}
          levelUpPulse={store.levelUpPulse}
          onPetTap={care.handlePetTap}
          onGiveSnack={care.handleGiveSnack}
          onOpenCompanion={() => {
            setCompanionInitialTab('sleep')
            setCompanionOpen(true)
          }}
          onOpenOuting={() => {
            setCompanionInitialTab('outing')
            setCompanionOpen(true)
          }}
          onRecallTrip={() => void outing.finishActiveTrip(true)}
          onExpandStage={() => setSheetSnap('half')}
        />

        <ChatRoom
          pet={state.pet}
          turns={state.turns}
          isReplying={chat.isReplying}
          isSearching={chat.isSearching}
          hasApiKey={hasKey}
          ttsEnabled={state.settings.ttsEnabled}
          speakingTurnId={chat.speakingTurnId}
          sheetSnap={sheetSnap}
          onChangeSheetSnap={setSheetSnap}
          onSend={(text, imgs, search) => void chat.handleSend(text, imgs, search)}
          onSpeakTurn={chat.handleSpeakTurn}
          onStopSpeech={chat.stopPetSpeech}
          onToggleLikeTurn={chat.handleToggleLikeTurn}
          onOpenSettings={() => setSettingsOpen(true)}
          onQuickWater={() => care.handleLogWater(250, '一杯開水')}
          onQuickSleep={care.handleStartSleep}
          onOpenOuting={() => {
            setCompanionInitialTab('outing')
            setCompanionOpen(true)
          }}
          onOpenDiary={() => {
            setNotebookInitialTab('diary')
            diary.handleMarkDiariesRead()
            setNotebookOpen(true)
          }}
        />
      </main>

      {state.sleep.isSleeping && state.sleep.sleepStartedAt && (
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
      )}

      <CompanionDrawer
        key={`care-${companionOpen ? companionInitialTab : 'closed'}`}
        open={companionOpen}
        initialTab={companionInitialTab}
        onClose={() => setCompanionOpen(false)}
        petName={state.pet.name}
        bond={state.pet.bond}
        weather={state.weather}
        isRefreshingWeather={care.isRefreshingWeather}
        onRefreshWeatherGps={() => void care.handleRefreshWeatherGps()}
        onSelectCity={(city, coords) => void care.handleSelectCity(city, coords)}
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
        onSyncHealthSleep={() => void care.handleSyncHealthSleep()}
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
        onDiscussInChat={(msg) => void chat.handleSend(msg, [], false)}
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
        onRecallTrip={() => void outing.finishActiveTrip(true)}
        onOpenAlbum={() => {
          setNotebookInitialTab('album')
          outing.handleMarkPostcardsRead()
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
        wishlist={state.wishlist}
        likedTurns={likedTurns}
        isWritingDiary={diary.isWritingDiary}
        isBackfillingVectors={store.isBackfillingVectors}
        canUseVectorEmbed={canEmbedWithGemini(state.settings)}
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
        onAddMemory={store.handleAddMemory}
        onDeleteMemory={store.handleDeleteMemory}
        onToggleMemoryTier={store.handleToggleMemoryTier}
        onBackfillVectors={() => void store.handleBackfillVectors()}
        onExportMarkdown={(fn, md) => void store.handleExportMarkdown(fn, md)}
        onCopyText={(txt, lbl) => void store.handleCopyText(txt, lbl)}
        onAddWish={store.handleAddWish}
        onToggleWishDone={store.handleToggleWishDone}
        onDeleteWish={store.handleDeleteWish}
        onToggleLikeTurn={chat.handleToggleLikeTurn}
        onWriteDiary={() => void diary.handleWriteDiary()}
        onDeleteDiary={diary.handleDeleteDiary}
        onReplyDiary={diary.handleReplyDiary}
        onMarkDiariesRead={diary.handleMarkDiariesRead}
        onMarkPostcardsRead={outing.handleMarkPostcardsRead}
        onSavePostcard={(card) => void outing.handleSavePostcard(card)}
        onDeletePostcard={outing.handleDeletePostcard}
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
        onUpdateSettings={store.handleUpdateSettings}
        onExportBackup={() => void store.handleExportBackup()}
        onImportBackup={(raw) => store.handleImportBackup(raw, () => setSettingsOpen(false))}
        onClearChat={() => store.handleClearChat(() => setSettingsOpen(false))}
        onResetAll={() =>
          store.handleResetAll((fresh) => {
            syncPomoPreset(fresh.pomodoro.focusPresetMin)
            setSettingsOpen(false)
          })
        }
        onToast={showToast}
      />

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
