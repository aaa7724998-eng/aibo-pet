import { Suspense } from 'react'
import type { useAppUpdater } from '../../hooks/useAppUpdater'
import type { useOutingAndGps } from '../../hooks/useOutingAndGps'
import type { usePetStore } from '../../hooks/usePetStore'
import type { useSleepAndCare } from '../../hooks/useSleepAndCare'
import { SettingsModal, SleepSanctuary } from '../../lazyPanels'
import { ArrivalPostcardLightbox } from './ArrivalPostcardLightbox'
import { ToastBar } from './ToastBar'
import { UpdateBanner } from './UpdateBanner'

interface AppOverlaysProps {
  updater: ReturnType<typeof useAppUpdater>
  store: ReturnType<typeof usePetStore>
  care: ReturnType<typeof useSleepAndCare>
  outing: ReturnType<typeof useOutingAndGps>
  settingsOpen: boolean
  onCloseSettings: () => void
}

export function AppOverlays({
  updater,
  store,
  care,
  outing,
  settingsOpen,
  onCloseSettings,
}: AppOverlaysProps) {
  const { state, showToast } = store

  return (
    <>
      <UpdateBanner updater={updater} showToast={showToast} />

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
            onClose={onCloseSettings}
            onUpdateSettings={store.handleUpdateSettings}
            onExportBackup={() => void store.handleExportBackup()}
            onExportTraining={() => void store.handleExportTrainingData()}
            onImportBackup={(raw) => {
              void store.handleImportBackup(raw, onCloseSettings)
            }}
            onClearChat={() => {
              void store.handleClearChat(onCloseSettings)
            }}
            onResetAll={() => {
              void store.handleResetAll((fresh) => {
                care.syncPomoPreset(fresh.pomodoro.focusPresetMin)
                onCloseSettings()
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
    </>
  )
}
