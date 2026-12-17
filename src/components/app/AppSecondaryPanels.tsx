import { Suspense } from 'react'
import type { CareTab } from '../CompanionDrawer'
import type { NotebookTab } from '../NotebookDrawer'
import type { useAppCallbacks } from '../../hooks/useAppCallbacks'
import type { useDiary } from '../../hooks/useDiary'
import type { useOutingAndGps } from '../../hooks/useOutingAndGps'
import type { usePetChat } from '../../hooks/usePetChat'
import type { usePetStore } from '../../hooks/usePetStore'
import type { useSleepAndCare } from '../../hooks/useSleepAndCare'
import { CompanionDrawer, NotebookDrawer } from '../../lazyPanels'
import { canEmbedWithGemini } from '../../services/vectorMemory'
import type { ChatTurn } from '../../types/pet'

interface AppSecondaryPanelsProps {
  activeTab: 'home' | 'chat' | 'life' | 'journal'
  lifeTab: CareTab
  onChangeLifeTab: (tab: CareTab) => void
  journalTab: NotebookTab
  onChangeJournalTab: (tab: NotebookTab) => void
  hasKey: boolean
  isNative: boolean
  isDevMode: boolean
  store: ReturnType<typeof usePetStore>
  care: ReturnType<typeof useSleepAndCare>
  outing: ReturnType<typeof useOutingAndGps>
  diary: ReturnType<typeof useDiary>
  chat: ReturnType<typeof usePetChat>
  callbacks: ReturnType<typeof useAppCallbacks>
  unreadDiaryCount: number
  unreadPostcardCount: number
  likedTurns: ChatTurn[]
  onOpenSettings: () => void
  onGoHome: () => void
  onOpenAlbumSection: () => void
  onOpenOutingSection: () => void
  onTriggerProactiveChat: () => void
}

export function AppSecondaryPanels({
  activeTab,
  lifeTab,
  onChangeLifeTab,
  journalTab,
  onChangeJournalTab,
  hasKey,
  isNative,
  isDevMode,
  store,
  care,
  outing,
  diary,
  chat,
  callbacks,
  unreadDiaryCount,
  unreadPostcardCount,
  likedTurns,
  onOpenSettings,
  onGoHome,
  onOpenAlbumSection,
  onOpenOutingSection,
  onTriggerProactiveChat,
}: AppSecondaryPanelsProps) {
  const { state } = store

  return (
    <>
      {activeTab === 'life' && (
        <div key="view-life" className="app-view-frame">
          <Suspense fallback={null}>
            <CompanionDrawer
              open
              activeTab={lifeTab}
              onChangeTab={onChangeLifeTab}
              hasApiKey={hasKey}
              onOpenSettings={onOpenSettings}
              onClose={onGoHome}
              petName={state.pet.name}
              bond={state.pet.bond}
              weather={state.weather}
              isRefreshingWeather={care.isRefreshingWeather}
              onRefreshWeatherGps={callbacks.onRefreshWeatherGps}
              onSelectCity={callbacks.onSelectCity}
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
              onSyncHealthSleep={callbacks.onSyncHealthSleep}
              onOpenHealthSettings={care.handleOpenHealthSettings}
              activeSound={care.activeSound}
              soundVolume={care.soundVolume}
              onChangeSound={care.handleChangeSound}
              onChangeSoundVolume={care.handleChangeSoundVolume}
              onDiscussInChat={callbacks.onDiscussInChat}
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
              onRecallTrip={callbacks.onRecallTrip}
              onOpenAlbum={onOpenAlbumSection}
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
              onChangeTab={onChangeJournalTab}
              hasApiKey={hasKey}
              developerMode={isDevMode}
              onOpenSettings={onOpenSettings}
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
              onClose={onGoHome}
              onUpdateOwnerName={callbacks.onUpdateOwnerName}
              onUpdatePetName={callbacks.onUpdatePetName}
              onAddMemory={store.handleAddMemory}
              onDeleteMemory={store.handleDeleteMemory}
              onToggleMemoryTier={store.handleToggleMemoryTier}
              onBackfillVectors={callbacks.onBackfillVectors}
              onConsolidateMemories={callbacks.onConsolidateMemories}
              onOrganizeMemories={callbacks.onOrganizeMemories}
              onRebuildMathMemories={callbacks.onRebuildMathMemories}
              onTriggerProactiveChat={onTriggerProactiveChat}
              onExportMarkdown={callbacks.onExportMarkdown}
              onCopyText={callbacks.onCopyText}
              onAddWish={store.handleAddWish}
              onToggleWishDone={store.handleToggleWishDone}
              onDeleteWish={store.handleDeleteWish}
              onSproutWish={store.handleSproutWish}
              onToggleLikeTurn={chat.handleToggleLikeTurn}
              onWriteDiary={callbacks.onWriteDiary}
              onDeleteDiary={diary.handleDeleteDiary}
              onReplyDiary={diary.handleReplyDiary}
              onMarkDiariesRead={diary.handleMarkDiariesRead}
              onMarkPostcardsRead={outing.handleMarkPostcardsRead}
              onSavePostcard={callbacks.onSavePostcard}
              onDeletePostcard={outing.handleDeletePostcard}
              onOpenOuting={onOpenOutingSection}
            />
          </Suspense>
        </div>
      )}
    </>
  )
}
