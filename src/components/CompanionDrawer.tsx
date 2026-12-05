import { CloudSun, Compass, Droplets, Gamepad2, Moon, Settings, Timer } from 'lucide-react'
import { memo, startTransition, useState } from 'react'
import { formatMMSS } from '../services/companionCare'
import type { HealthConnectStatus } from '../services/healthConnectBridge'
import { formatSleepDuration } from '../services/sleepService'
import type {
  ActiveTrip,
  BoardGameStats,
  ChatImage,
  ExpressionId,
  HydrationState,
  PomodoroState,
  SleepState,
  SnackId,
  SoundscapeId,
  WeatherState,
} from '../types/pet'
import { type BoardGame, BoardGamesPanel } from './companion/BoardGamesPanel'
import { FocusPanel } from './companion/FocusPanel'
import { getWaterPct } from './companion/helpers'
import { OutingPanel } from './companion/OutingPanel'
import { SleepPanel } from './companion/SleepPanel'
import { useCitySearchForm, useManualSleepForm, useOutingForm } from './companion/useCompanionForms'
import { WaterPanel } from './companion/WaterPanel'
import { WeatherPanel } from './companion/WeatherPanel'

export type CareTab = 'outing' | 'sleep' | 'focus' | 'water' | 'weather' | 'gomoku'

interface CompanionDrawerProps {
  open: boolean
  activeTab: CareTab
  onChangeTab: (tab: CareTab) => void
  hasApiKey: boolean
  onOpenSettings: () => void
  onClose: () => void
  petName: string
  bond: number
  weather: WeatherState
  isRefreshingWeather: boolean
  onRefreshWeatherGps: () => void
  onSelectCity: (city: string, coords?: { lat: number; lon: number }) => void
  onChangeAccessoryMode: (mode: WeatherState['accessoryMode']) => void
  hydration: HydrationState
  onLogWater: (ml: number, label: string) => void
  onUndoWater: () => void
  onChangeWaterGoal: (goalMl: number) => void
  pomodoro: PomodoroState
  pomoRunning: boolean
  pomoPhase: 'focus' | 'break'
  pomoTaskLabel: string
  pomoSecondsLeft: number
  onChangePomoTaskLabel: (label: string) => void
  onStartPausePomo: () => void
  onResetPomo: () => void
  onEarlyCompletePomo: () => void
  onTogglePomoPhase: (phase: 'focus' | 'break') => void
  onSelectPomoMinutes: (min: number) => void
  onSelectBreakMinutes: (min: number) => void
  sleep: SleepState
  hcStatus: HealthConnectStatus | null
  onStartSleep: () => void
  onAddManualSleep: (hours: number, bedHour: number) => void
  onDeleteSleepSession: (id: string) => void
  isNativeAndroid: boolean
  isSyncingHealth: boolean
  onSyncHealthSleep: () => void
  onOpenHealthSettings: () => void
  activeSound: SoundscapeId
  soundVolume: number
  onChangeSound: (id: SoundscapeId) => void
  onChangeSoundVolume: (vol: number) => void
  gomokuStats: BoardGameStats
  chessStats: BoardGameStats
  onGomokuReact: (banter: string, expression: ExpressionId) => void
  onGomokuComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onChessComplete: (winner: 'user' | 'aibo' | 'draw') => void
  onDiscussInChat: (message: string) => void
  activeTrip: ActiveTrip | null
  tripSecondsLeft: number
  visitedSpotCount: number
  souvenirCount: number
  isCreatingPostcard: boolean
  isStartingTrip: boolean
  nearbyScanInfo: string
  onCreatePhotoOuting: (image: ChatImage, placeLabel: string) => Promise<void>
  onStartSoloTrip: (opts: {
    snackId: SnackId
    durationMin: number
    useGps: boolean
    radiusMeters: number
  }) => Promise<void>
  onScanNearbyPois: (radiusMeters: number) => Promise<void>
  onRecallTrip: () => void
  onOpenAlbum: () => void
}

const CARE_TABS = [
  ['outing', Compass, '外出'],
  ['sleep', Moon, '睡眠'],
  ['focus', Timer, '專注'],
  ['water', Droplets, '喝水'],
  ['weather', CloudSun, '天氣'],
  ['gomoku', Gamepad2, '下棋'],
] as const

export const CompanionDrawer = memo(function CompanionDrawer({
  open,
  activeTab: tab,
  onChangeTab,
  hasApiKey,
  onOpenSettings,
  onClose,
  petName,
  bond,
  weather,
  isRefreshingWeather,
  onRefreshWeatherGps,
  onSelectCity,
  onChangeAccessoryMode,
  hydration,
  onLogWater,
  onUndoWater,
  onChangeWaterGoal,
  pomodoro,
  pomoRunning,
  pomoPhase,
  pomoTaskLabel,
  pomoSecondsLeft,
  onChangePomoTaskLabel,
  onStartPausePomo,
  onResetPomo,
  onEarlyCompletePomo,
  onTogglePomoPhase,
  onSelectPomoMinutes,
  onSelectBreakMinutes,
  sleep,
  hcStatus,
  onStartSleep,
  onAddManualSleep,
  onDeleteSleepSession,
  isNativeAndroid,
  isSyncingHealth,
  onSyncHealthSleep,
  onOpenHealthSettings,
  activeSound,
  soundVolume,
  onChangeSound,
  onChangeSoundVolume,
  gomokuStats,
  chessStats,
  onGomokuReact,
  onGomokuComplete,
  onChessComplete,
  onDiscussInChat,
  activeTrip,
  tripSecondsLeft,
  visitedSpotCount,
  souvenirCount,
  isCreatingPostcard,
  isStartingTrip,
  nearbyScanInfo,
  onCreatePhotoOuting,
  onStartSoloTrip,
  onScanNearbyPois,
  onRecallTrip,
  onOpenAlbum,
}: CompanionDrawerProps) {
  const setTab = (next: CareTab) => {
    startTransition(() => onChangeTab(next))
  }
  const [boardGame, setBoardGame] = useState<BoardGame>('gomoku')
  const outingForm = useOutingForm(bond)
  const manualSleepForm = useManualSleepForm()
  const citySearchForm = useCitySearchForm()
  const [todayDateLabel] = useState(() =>
    new Intl.DateTimeFormat('zh-TW', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    }).format(new Date())
  )

  if (!open) return null

  const waterPct = getWaterPct(hydration.todayMl, hydration.goalMl)
  const latestSleep = sleep.sessions[0] ?? null

  return (
    <section className="editorial-page-view life-page-view" aria-label="今日生活與陪伴">
      <div className="editorial-page-inner">
        <header className="editorial-header">
          <div>
            <div className="editorial-eyebrow">
              {todayDateLabel}
              {weather.current ? ` · ${weather.current.emoji} ${Math.round(weather.current.temperatureC)}°C` : ''}
            </div>
            <h1 className="editorial-title">今日生活</h1>
          </div>
          <button
            type="button"
            className={`room-icon-orb ${!hasApiKey ? 'attention' : ''}`}
            onClick={onOpenSettings}
            aria-label="開啟設定"
            title={hasApiKey ? '設定' : '填入 Gemini API Key'}
          >
            <Settings size={17} />
          </button>
        </header>

        {/* Live Glance Summary Strip */}
        <div className="life-glance-strip" aria-label="今日狀態速覽">
          <button
            type="button"
            className={`life-glance-card ${tab === 'sleep' ? 'active' : ''}`}
            onClick={() => setTab('sleep')}
          >
            <span className="glance-label">🌙 睡眠</span>
            <strong className="glance-value">
              {latestSleep ? formatSleepDuration(latestSleep.durationMin) : '尚未記錄'}
            </strong>
            <span className="glance-sub">
              {latestSleep ? `${latestSleep.score} 分` : '點此記昨晚'}
            </span>
          </button>

          <button
            type="button"
            className={`life-glance-card ${tab === 'water' ? 'active' : ''}`}
            onClick={() => setTab('water')}
          >
            <span className="glance-label">💧 喝水</span>
            <strong className="glance-value">{hydration.todayMl} ml</strong>
            <span className="glance-sub">達成 {waterPct}%</span>
          </button>

          <button
            type="button"
            className={`life-glance-card ${tab === 'focus' ? 'active' : ''}`}
            onClick={() => setTab('focus')}
          >
            <span className="glance-label">🍅 專注</span>
            <strong className="glance-value">
              {pomoRunning ? formatMMSS(pomoSecondsLeft) : `${pomodoro.todaySessions} 顆`}
            </strong>
            <span className="glance-sub">
              {pomoRunning ? '計時中' : `共 ${pomodoro.todayMinutes} 分`}
            </span>
          </button>
        </div>

        <div className="care-tabs care-tabs-scroll editorial-pill-tabs" role="tablist" aria-label="生活工具分頁">
          {CARE_TABS.map(([id, Icon, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={`care-tab-btn ${tab === id ? 'active' : ''}`}
              onClick={() => setTab(id)}
            >
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>

        <div className="editorial-body">
          <div key={tab} className="tab-pane-enter">
            {tab === 'outing' && (
              <OutingPanel
                form={outingForm}
                petName={petName}
                bond={bond}
                weatherCity={weather.current?.city}
                activeTrip={activeTrip}
                tripSecondsLeft={tripSecondsLeft}
                visitedSpotCount={visitedSpotCount}
                souvenirCount={souvenirCount}
                isCreatingPostcard={isCreatingPostcard}
                isStartingTrip={isStartingTrip}
                nearbyScanInfo={nearbyScanInfo}
                onCreatePhotoOuting={onCreatePhotoOuting}
                onStartSoloTrip={onStartSoloTrip}
                onScanNearbyPois={onScanNearbyPois}
                onRecallTrip={onRecallTrip}
                onOpenAlbum={onOpenAlbum}
                onClose={onClose}
              />
            )}
            {tab === 'sleep' && (
              <SleepPanel
                form={manualSleepForm}
                petName={petName}
                sleep={sleep}
                hcStatus={hcStatus}
                isNativeAndroid={isNativeAndroid}
                isSyncingHealth={isSyncingHealth}
                activeSound={activeSound}
                soundVolume={soundVolume}
                onStartSleep={onStartSleep}
                onAddManualSleep={onAddManualSleep}
                onDeleteSleepSession={onDeleteSleepSession}
                onSyncHealthSleep={onSyncHealthSleep}
                onOpenHealthSettings={onOpenHealthSettings}
                onChangeSound={onChangeSound}
                onChangeSoundVolume={onChangeSoundVolume}
                onDiscussInChat={onDiscussInChat}
                onClose={onClose}
              />
            )}
            {tab === 'focus' && (
              <FocusPanel
                petName={petName}
                pomodoro={pomodoro}
                pomoRunning={pomoRunning}
                pomoPhase={pomoPhase}
                pomoTaskLabel={pomoTaskLabel}
                pomoSecondsLeft={pomoSecondsLeft}
                onChangePomoTaskLabel={onChangePomoTaskLabel}
                onStartPausePomo={onStartPausePomo}
                onResetPomo={onResetPomo}
                onEarlyCompletePomo={onEarlyCompletePomo}
                onTogglePomoPhase={onTogglePomoPhase}
                onSelectPomoMinutes={onSelectPomoMinutes}
                onSelectBreakMinutes={onSelectBreakMinutes}
                onDiscussInChat={onDiscussInChat}
                onClose={onClose}
              />
            )}
            {tab === 'water' && (
              <WaterPanel
                hydration={hydration}
                onLogWater={onLogWater}
                onUndoWater={onUndoWater}
                onChangeWaterGoal={onChangeWaterGoal}
              />
            )}
            {tab === 'weather' && (
              <WeatherPanel
                form={citySearchForm}
                petName={petName}
                bond={bond}
                weather={weather}
                isRefreshingWeather={isRefreshingWeather}
                onRefreshWeatherGps={onRefreshWeatherGps}
                onSelectCity={onSelectCity}
                onChangeAccessoryMode={onChangeAccessoryMode}
              />
            )}
            {tab === 'gomoku' && (
              <BoardGamesPanel
                boardGame={boardGame}
                onChangeBoardGame={setBoardGame}
                petName={petName}
                bond={bond}
                gomokuStats={gomokuStats}
                chessStats={chessStats}
                onGomokuReact={onGomokuReact}
                onGomokuComplete={onGomokuComplete}
                onChessComplete={onChessComplete}
                onDiscussInChat={onDiscussInChat}
                onClose={onClose}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  )
})
