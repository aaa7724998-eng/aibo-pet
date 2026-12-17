// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SleepState } from '../types/pet'
import { createInitialPetState } from '../services/storage'
import { CompanionDrawer, type CareTab } from './CompanionDrawer'

afterEach(cleanup)

function Harness({
  initialTab = 'outing',
  onLogWater = vi.fn(),
  sleepOverride,
}: {
  initialTab?: CareTab
  onLogWater?: (ml: number, label: string) => void
  sleepOverride?: SleepState
}) {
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
      sleep={sleepOverride ?? s.sleep}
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
  it('renders five tabs and marks the active one', () => {
    render(<Harness />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(5)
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

  it('shows honest 陪睡時長 without fake score for duration_only runs and shows score + stages for wearable records', () => {
    const start = new Date('2026-12-16T00:00:00').getTime()
    const end = start + 450 * 60_000
    render(
      <Harness
        initialTab="sleep"
        sleepOverride={{
          isSleeping: false,
          sleepStartedAt: null,
          sessions: [
            {
              id: 's-dur',
              startTimeMs: start,
              endTimeMs: end,
              durationMin: 450,
              score: 100,
              source: 'companion',
              sourceLabel: '陪睡時長紀錄（放床墊角邊可測翻身）',
              trackingQuality: 'duration_only',
            },
          ],
        }}
      />
    )
    expect(screen.getAllByText(/陪睡時長/).length).toBeGreaterThan(0)
    expect(screen.queryByText(/100 分/)).toBeNull()
    expect(screen.getByText(/未偵測到翻身或手錶分期/)).toBeTruthy()

    cleanup()
    render(
      <Harness
        initialTab="sleep"
        sleepOverride={{
          isSleeping: false,
          sleepStartedAt: null,
          sessions: [
            {
              id: 's-watch',
              startTimeMs: start,
              endTimeMs: end,
              durationMin: 450,
              deepMin: 95,
              remMin: 90,
              lightMin: 255,
              awakeMin: 10,
              score: 96,
              source: 'health_connect',
              sourceLabel: 'Garmin',
              trackingQuality: 'wearable_stages',
            },
          ],
        }}
      />
    )
    expect(screen.getAllByText(/96 分/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/深眠/).length).toBeGreaterThan(0)
  })
})
