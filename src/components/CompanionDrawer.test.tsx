// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialPetState } from '../services/storage'
import { CompanionDrawer, type CareTab } from './CompanionDrawer'

afterEach(cleanup)

function Harness({ initialTab = 'outing', onLogWater = vi.fn() }: { initialTab?: CareTab; onLogWater?: (ml: number, label: string) => void }) {
  const [tab, setTab] = useState<CareTab>(initialTab)
  const s = createInitialPetState(1_700_000_000_000)
  const fn = vi.fn
  return (
    <CompanionDrawer
      open
      activeTab={tab}
      onChangeTab={setTab}
      hasApiKey
      onOpenSettings={fn()}
      onClose={fn()}
      petName={s.pet.name}
      bond={s.pet.bond}
      weather={s.weather}
      isRefreshingWeather={false}
      onRefreshWeatherGps={fn()}
      onSelectCity={fn()}
      onChangeAccessoryMode={fn()}
      hydration={s.hydration}
      onLogWater={onLogWater}
      onUndoWater={fn()}
      onChangeWaterGoal={fn()}
      pomodoro={s.pomodoro}
      pomoRunning={false}
      pomoPhase="focus"
      pomoTaskLabel=""
      pomoSecondsLeft={25 * 60}
      onChangePomoTaskLabel={fn()}
      onStartPausePomo={fn()}
      onResetPomo={fn()}
      onEarlyCompletePomo={fn()}
      onTogglePomoPhase={fn()}
      onSelectPomoMinutes={fn()}
      onSelectBreakMinutes={fn()}
      sleep={s.sleep}
      hcStatus={null}
      onStartSleep={fn()}
      onAddManualSleep={fn()}
      onDeleteSleepSession={fn()}
      isNativeAndroid={false}
      isSyncingHealth={false}
      onSyncHealthSleep={fn()}
      onOpenHealthSettings={fn()}
      activeSound="off"
      soundVolume={0.5}
      onChangeSound={fn()}
      onChangeSoundVolume={fn()}
      gomokuStats={s.gomokuStats}
      chessStats={s.chessStats}
      onGomokuReact={fn()}
      onGomokuComplete={fn()}
      onChessComplete={fn()}
      onDiscussInChat={fn()}
      activeTrip={null}
      tripSecondsLeft={0}
      visitedSpotCount={0}
      souvenirCount={0}
      isCreatingPostcard={false}
      isStartingTrip={false}
      nearbyScanInfo=""
      onCreatePhotoOuting={vi.fn().mockResolvedValue(undefined)}
      onStartSoloTrip={vi.fn().mockResolvedValue(undefined)}
      onScanNearbyPois={vi.fn().mockResolvedValue(undefined)}
      onRecallTrip={fn()}
      onOpenAlbum={fn()}
    />
  )
}

describe('CompanionDrawer', () => {
  it('renders six tabs and marks the active one', () => {
    render(<Harness />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(6)
    expect(screen.getByRole('tab', { name: /外出/ }).getAttribute('aria-selected')).toBe('true')
  })

  it.each([
    ['睡眠'],
    ['專注'],
    ['喝水'],
    ['天氣'],
    ['外出'],
  ])('switches to the %s panel without crashing', (label) => {
    render(<Harness initialTab={label === '外出' ? 'sleep' : 'outing'} />)
    fireEvent.click(screen.getByRole('tab', { name: new RegExp(label) }))
    expect(screen.getByRole('tab', { name: new RegExp(label) }).getAttribute('aria-selected')).toBe('true')
  })
})
