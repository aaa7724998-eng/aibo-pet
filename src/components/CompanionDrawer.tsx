import {
  Camera,
  CheckCircle2,
  CloudSun,
  Compass,
  Droplets,
  ExternalLink,
  Flame,
  Gamepad2,
  Image as ImageIcon,
  MessageCircle,
  Moon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Timer,
  Trash2,
  Undo2,
} from 'lucide-react'
import { lazy, memo, startTransition, Suspense, useMemo, useRef, useState } from 'react'
import { SNACKS } from '../config/models'
import { getBondStage } from '../services/bondStages'
import {
  DRINK_PRESETS,
  formatMMSS,
  getLast7DaysWater,
  POMO_TASK_PRESETS,
  WATER_GOAL_PRESETS,
} from '../services/companionCare'
import { GPS_RADIUS_OPTIONS, getMaxGpsRadiusMeters } from '../services/gpsRoamingService'
import type { HealthConnectStatus } from '../services/healthConnectBridge'
import { getUnlockedSpots, OUTING_SPOTS } from '../services/outingService'
import {
  buildSleepChatMessage,
  formatSleepDuration,
  formatStageCompact,
  hasSleepStages,
} from '../services/sleepService'
import {
  type CitySearchResult,
  getWeatherPetTip,
  searchGlobalCities,
  TAIWAN_CITIES,
} from '../services/weatherService'
import type {
  ActiveTrip,
  BoardGameStats,
  ChatImage,
  ExpressionId,
  HydrationState,
  PomodoroState,
  SleepSession,
  SleepState,
  SnackId,
  SoundscapeId,
  WeatherState,
} from '../types/pet'
import { compressImageFile } from '../utils/image'

const ChessBoard = lazy(() =>
  import('./ChessBoard').then((m) => ({ default: m.ChessBoard }))
)
const GomokuBoard = lazy(() =>
  import('./GomokuBoard').then((m) => ({ default: m.GomokuBoard }))
)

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

function formatDayShort(ms: number): string {
  const d = new Date(ms)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function formatTimeHHMM(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatRelativeUpdated(ts: number): string {
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000))
  if (diffMin < 1) return '剛剛更新'
  if (diffMin < 60) return `${diffMin} 分前更新`
  const h = Math.floor(diffMin / 60)
  return `${h} 小時前更新`
}

function getSleepSourceDisplay(s: SleepSession): string {
  if (s.sourceLabel) return s.sourceLabel
  if (s.source === 'health_connect') return 'Android 健康連線'
  if (s.source === 'companion') return '陪睡計時'
  return '手動補記'
}

function SleepStageBar({ session }: { session: SleepSession }) {
  if (!hasSleepStages(session)) return null
  const deep = Math.max(0, session.deepMin ?? 0)
  const rem = Math.max(0, session.remMin ?? 0)
  const light = Math.max(0, session.lightMin ?? 0)
  const awake = Math.max(0, session.awakeMin ?? 0)
  const sum = Math.max(1, deep + rem + light + awake)

  const deepPct = Math.round((deep / sum) * 100)
  const remPct = Math.round((rem / sum) * 100)
  const lightPct = Math.round((light / sum) * 100)
  const awakePct = Math.max(0, 100 - deepPct - remPct - lightPct)

  return (
    <div className="sleep-stage-wrap">
      <div className="sleep-stage-bar" role="img" aria-label="睡眠階段比例">
        {deep > 0 && <div className="stage-seg deep" style={{ width: `${deepPct}%` }} title={`深眠 ${deep}分`} />}
        {rem > 0 && <div className="stage-seg rem" style={{ width: `${remPct}%` }} title={`REM ${rem}分`} />}
        {light > 0 && <div className="stage-seg light" style={{ width: `${lightPct}%` }} title={`淺眠 ${light}分`} />}
        {awake > 0 && <div className="stage-seg awake" style={{ width: `${awakePct}%` }} title={`清醒 ${awake}分`} />}
      </div>
      <div className="sleep-stage-legend">
        {deep > 0 && (
          <span className="stage-pill">
            <i className="stage-dot deep" /> 深眠 {formatStageCompact(deep)} ({deepPct}%)
          </span>
        )}
        {rem > 0 && (
          <span className="stage-pill">
            <i className="stage-dot rem" /> REM {formatStageCompact(rem)} ({remPct}%)
          </span>
        )}
        {light > 0 && (
          <span className="stage-pill">
            <i className="stage-dot light" /> 淺眠 {formatStageCompact(light)}
          </span>
        )}
        {awake > 0 && (
          <span className="stage-pill">
            <i className="stage-dot awake" /> 清醒 {formatStageCompact(awake)}
          </span>
        )}
      </div>
    </div>
  )
}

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
  const [boardGame, setBoardGame] = useState<'gomoku' | 'chess'>('gomoku')
  const [showManualSleep, setShowManualSleep] = useState(false)
  const [manualHours, setManualHours] = useState(7.5)
  const [manualBedHour, setManualBedHour] = useState(23)
  const [placeInput, setPlaceInput] = useState('')
  const [selectedSnack, setSelectedSnack] = useState<SnackId>('daifuku')
  const [selectedDuration, setSelectedDuration] = useState<number>(20)
  const [tripMode, setTripMode] = useState<'gps' | 'classic'>('gps')
  const [selectedRadius, setSelectedRadius] = useState<number>(() => getMaxGpsRadiusMeters(bond))
  const [waterSplash, setWaterSplash] = useState(false)
  const [cityQuery, setCityQuery] = useState('')
  const [cityResults, setCityResults] = useState<CitySearchResult[]>([])
  const [searchingCity, setSearchingCity] = useState(false)
  const [todayDateLabel] = useState(() =>
    new Intl.DateTimeFormat('zh-TW', {
      month: 'long',
      day: 'numeric',
      weekday: 'short',
    }).format(new Date())
  )
  const cameraRef = useRef<HTMLInputElement>(null)
  const albumRef = useRef<HTMLInputElement>(null)

  const water7Days = useMemo(() => getLast7DaysWater(hydration), [hydration])

  if (!open) return null

  const unlockedSpots = getUnlockedSpots(bond)
  const currentStageLevel = getBondStage(bond).level
  const maxRadius = getMaxGpsRadiusMeters(bond)
  const effectiveRadius = Math.min(selectedRadius, maxRadius)

  const handlePickedPhoto = async (file: File | null) => {
    if (!file) return
    try {
      const compressed = await compressImageFile(file)
      if (!compressed) return
      const label = placeInput.trim() || weather.current?.city || '外面某個角落'
      await onCreatePhotoOuting(compressed, label)
      setPlaceInput('')
    } finally {
      if (cameraRef.current) cameraRef.current.value = ''
      if (albumRef.current) albumRef.current.value = ''
    }
  }

  const handleCitySearch = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = cityQuery.trim()
    if (!q || searchingCity) return
    setSearchingCity(true)
    try {
      const hits = await searchGlobalCities(q)
      setCityResults(hits)
    } finally {
      setSearchingCity(false)
    }
  }

  const triggerWaterLog = (ml: number, label: string) => {
    setWaterSplash(true)
    window.setTimeout(() => setWaterSplash(false), 680)
    onLogWater(ml, label)
  }

  const waterPct = Math.min(100, Math.round((hydration.todayMl / Math.max(1, hydration.goalMl)) * 100))
  const recent7 = sleep.sessions.slice(0, 7).reverse()
  const latestSleep = sleep.sessions[0] ?? null
  const avgSleepMin =
    sleep.sessions.length > 0
      ? Math.round(
          sleep.sessions.slice(0, 7).reduce((sum, s) => sum + s.durationMin, 0) /
            Math.min(7, sleep.sessions.length)
        )
      : 0

  const pomoTotalSec =
    (pomoPhase === 'focus' ? pomodoro.focusPresetMin : (pomodoro.breakPresetMin ?? 5)) * 60
  const pomoElapsedSec = Math.max(0, pomoTotalSec - pomoSecondsLeft)
  const pomoProgress = Math.max(0, Math.min(1, pomoSecondsLeft / Math.max(1, pomoTotalSec)))
  const ringRadius = 64
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringOffset = ringCircumference * (1 - pomoProgress)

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
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'outing'}
            className={`care-tab-btn ${tab === 'outing' ? 'active' : ''}`}
            onClick={() => setTab('outing')}
          >
            <Compass size={13} /> 外出
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'sleep'}
            className={`care-tab-btn ${tab === 'sleep' ? 'active' : ''}`}
            onClick={() => setTab('sleep')}
          >
            <Moon size={13} /> 睡眠
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'focus'}
            className={`care-tab-btn ${tab === 'focus' ? 'active' : ''}`}
            onClick={() => setTab('focus')}
          >
            <Timer size={13} /> 專注
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'water'}
            className={`care-tab-btn ${tab === 'water' ? 'active' : ''}`}
            onClick={() => setTab('water')}
          >
            <Droplets size={13} /> 喝水
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'weather'}
            className={`care-tab-btn ${tab === 'weather' ? 'active' : ''}`}
            onClick={() => setTab('weather')}
          >
            <CloudSun size={13} /> 天氣
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'gomoku'}
            className={`care-tab-btn ${tab === 'gomoku' ? 'active' : ''}`}
            onClick={() => setTab('gomoku')}
          >
            <Gamepad2 size={13} /> 下棋
          </button>
        </div>

        <div className="editorial-body">
          <div key={tab} className="tab-pane-enter">
          {tab === 'outing' && (
            <div className="care-section">
              <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  📷 帶 {petName} 看真實的外面
                </div>
                <div className="field-hint">
                  拍下眼前的天空、街道、咖啡廳或海邊，她會仔細看照片並合成一張屬於你們的拍立得合照！
                </div>

                <div className="field-group" style={{ marginTop: 10 }}>
                  <input
                    className="text-input"
                    value={placeInput}
                    onChange={(e) => setPlaceInput(e.target.value)}
                    placeholder={
                      weather.current?.city
                        ? `地點小標籤（留白預設：${weather.current.city}）`
                        : '地點小標籤，例如：淡水河邊、家附近公園'
                    }
                    maxLength={24}
                  />
                </div>

                <input
                  ref={cameraRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: 'none' }}
                  onChange={(e) => void handlePickedPhoto(e.target.files?.[0] ?? null)}
                />
                <input
                  ref={albumRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => void handlePickedPhoto(e.target.files?.[0] ?? null)}
                />

                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                    disabled={isCreatingPostcard}
                    onClick={() => cameraRef.current?.click()}
                  >
                    <Camera size={15} />
                    {isCreatingPostcard ? '正在沖洗拍立得…' : '現場拍一張'}
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    disabled={isCreatingPostcard}
                    onClick={() => albumRef.current?.click()}
                  >
                    <ImageIcon size={14} /> 選相簿
                  </button>
                </div>
              </div>

              <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>🎒 幫她裝小背包自己去散步</span>
                  <span className="field-hint">
                    已解鎖 {unlockedSpots.length}/{OUTING_SPOTS.length} 處
                  </span>
                </div>
                <div className="field-hint" style={{ marginTop: 4 }}>
                  熟度越高她敢走得越遠（家門口 → 城市 → 海邊山間 → 夢幻遠方），回家會帶回風景明信片與路邊小紀念品。
                </div>

                {activeTrip ? (
                  <div className="quota-card" style={{ marginTop: 12 }}>
                    <div style={{ fontWeight: 700, fontSize: 13.5 }}>
                      🐾 正在「{activeTrip.spotName}」散步中
                    </div>
                    <div className="field-hint" style={{ marginTop: 4 }}>
                      預計還有 {formatMMSS(tripSecondsLeft)} 回家；期間一樣可以照常聊天喔！
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ marginTop: 10, fontSize: 12.5 }}
                      onClick={onRecallTrip}
                    >
                      🏡 提早叫她回家
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="field-group" style={{ marginTop: 10 }}>
                      <span className="field-label">散步探索方式</span>
                      <div className="seg-tabs">
                        <button
                          type="button"
                          className={`seg-tab ${tripMode === 'gps' ? 'active' : ''}`}
                          onClick={() => setTripMode('gps')}
                        >
                          📍 附近真實地點 (GPS)
                        </button>
                        <button
                          type="button"
                          className={`seg-tab ${tripMode === 'classic' ? 'active' : ''}`}
                          onClick={() => setTripMode('classic')}
                        >
                          ✨ 經典想像地圖
                        </button>
                      </div>
                    </div>

                    {tripMode === 'gps' && (
                      <div className="field-group" style={{ marginTop: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span className="field-label">GPS 探索半徑（隨熟度擴大）</span>
                          <button
                            type="button"
                            className="btn-secondary"
                            style={{ fontSize: 11.5, padding: '3px 8px' }}
                            disabled={isStartingTrip}
                            onClick={() => void onScanNearbyPois(effectiveRadius)}
                          >
                            🔍 掃描附近
                          </button>
                        </div>
                        <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                          {GPS_RADIUS_OPTIONS.map((opt) => {
                            const locked = opt.minLevel > currentStageLevel
                            return (
                              <button
                                key={opt.meters}
                                type="button"
                                disabled={locked}
                                className={`chip-opt ${!locked && effectiveRadius === opt.meters ? 'selected' : ''} ${locked ? 'gps-radius-locked' : ''}`}
                                onClick={() => setSelectedRadius(opt.meters)}
                                title={locked ? `熟度 Lv.${opt.minLevel} 解鎖` : `探索周圍 ${opt.label}`}
                              >
                                <div>{opt.label}</div>
                                {locked && <div style={{ fontSize: 10, opacity: 0.72 }}>Lv.{opt.minLevel}</div>}
                              </button>
                            )
                          })}
                        </div>
                        {nearbyScanInfo && (
                          <div className="field-hint" style={{ marginTop: 4 }}>
                            {nearbyScanInfo}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="field-group" style={{ marginTop: 8 }}>
                      <span className="field-label">塞進背包的點心</span>
                      <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                        {SNACKS.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            className={`chip-opt ${selectedSnack === s.id ? 'selected' : ''}`}
                            onClick={() => setSelectedSnack(s.id)}
                          >
                            {s.emoji} {s.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="field-group" style={{ marginTop: 8 }}>
                      <span className="field-label">這次想讓她去多久</span>
                      <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                        {[
                          { min: 5, label: '5 分小繞' },
                          { min: 20, label: '20 分附近' },
                          { min: 60, label: '60 分遠足' },
                        ].map((opt) => (
                          <button
                            key={opt.min}
                            type="button"
                            className={`chip-opt ${selectedDuration === opt.min ? 'selected' : ''}`}
                            onClick={() => setSelectedDuration(opt.min)}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="btn-primary"
                      style={{ marginTop: 12, width: '100%' }}
                      disabled={isStartingTrip}
                      onClick={() => {
                        void onStartSoloTrip({
                          snackId: selectedSnack,
                          durationMin: selectedDuration,
                          useGps: tripMode === 'gps',
                          radiusMeters: effectiveRadius,
                        }).then(() => onClose())
                      }}
                    >
                      {isStartingTrip
                        ? '📡 正在偵測附近好玩的地方…'
                        : tripMode === 'gps'
                          ? `📍 讓 ${petName} 去周圍 ${GPS_RADIUS_OPTIONS.find((o) => o.meters === effectiveRadius)?.label ?? '附近'} 探險`
                          : `🎒 讓 ${petName} 背小背包出發`}
                    </button>
                  </>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    marginTop: 12,
                    paddingTop: 10,
                    borderTop: '1px solid var(--border)',
                  }}
                >
                  <span className="field-hint">
                    已去過 {visitedSpotCount} 處 · 紀念品 {souvenirCount}/{OUTING_SPOTS.length}
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 12, padding: '5px 10px' }}
                    onClick={() => {
                      onClose()
                      onOpenAlbum()
                    }}
                  >
                    🖼️ 看明信片相簿
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'sleep' && (
            <div className="care-section">
              {/* Android Health Connect Status & Stage Sync Card */}
              {isNativeAndroid && (
                <div className="hc-status-card">
                  <div className="hc-status-head">
                    <span className="hc-status-title">
                      {hcStatus?.granted
                        ? '🟢 Android 健康連線已授權'
                        : hcStatus?.available
                          ? '🟡 尚未授權健康連線（含深眠/REM）'
                          : '⚪ 尚未啟用 Android 健康連線'}
                    </span>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '4px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      onClick={onOpenHealthSettings}
                    >
                      <ExternalLink size={12} /> 健康設定
                    </button>
                  </div>
                  <div className="field-hint" style={{ marginTop: 4 }}>
                    支援讀取小米手環、Samsung Health、Fitbit、Garmin 等手錶寫入的深眠、REM、淺眠與清醒階段；陪睡模式醒來也會自動寫回健康連線。
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ marginTop: 10, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                    onClick={onSyncHealthSleep}
                    disabled={isSyncingHealth}
                  >
                    <RefreshCw size={14} className={isSyncingHealth ? 'spin-icon' : ''} />
                    {isSyncingHealth
                      ? '正在同步深眠／REM 資料…'
                      : hcStatus?.granted
                        ? '立即同步最近 7 天睡眠（含深眠／REM）'
                        : '授權並同步手錶睡眠資料'}
                  </button>
                </div>
              )}

              {/* Bedtime Sanctuary Launcher */}
              <div className="pomo-clock-card">
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  🌙 晚安陪睡模式
                </div>
                <div className="field-hint">
                  進入低亮度暖暗星空畫面，{petName} 會安靜陪著你入睡並記錄睡眠時長。
                </div>
                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      onClose()
                      onStartSleep()
                    }}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <Moon size={14} /> 晚安，陪我睡
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setShowManualSleep((v) => !v)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  >
                    <Plus size={14} /> 補記昨晚
                  </button>
                </div>
              </div>

              {showManualSleep && (
                <div className="quota-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-sleep-hours">
                      昨晚睡了幾小時（{manualHours.toFixed(1)} 小時）
                    </label>
                    <input
                      id="manual-sleep-hours"
                      type="range"
                      min={2}
                      max={12}
                      step={0.5}
                      value={manualHours}
                      onChange={(e) => setManualHours(Number(e.target.value))}
                    />
                  </div>
                  <div className="field-group">
                    <label className="field-label" htmlFor="manual-bed-hour">
                      大約幾點入睡（{String(manualBedHour).padStart(2, '0')}:00）
                    </label>
                    <input
                      id="manual-bed-hour"
                      type="range"
                      min={0}
                      max={23}
                      step={1}
                      value={manualBedHour}
                      onChange={(e) => setManualBedHour(Number(e.target.value))}
                    />
                  </div>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => {
                      onAddManualSleep(manualHours, manualBedHour)
                      setShowManualSleep(false)
                    }}
                  >
                    記下這筆睡眠
                  </button>
                </div>
              )}

              {/* Latest Sleep Stage Spotlight */}
              {latestSleep && (
                <div className="sleep-spotlight-card">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <div>
                      <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                        最近一次睡眠 · {formatDayShort(latestSleep.endTimeMs)} ({formatTimeHHMM(latestSleep.startTimeMs)} → {formatTimeHHMM(latestSleep.endTimeMs)})
                      </div>
                      <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                        {formatSleepDuration(latestSleep.durationMin)}
                        <span className="sleep-score-chip">{latestSleep.score} 分</span>
                      </div>
                    </div>
                    <span className="sleep-source-badge">
                      {latestSleep.source === 'health_connect' ? '⌚' : '🌙'} {getSleepSourceDisplay(latestSleep)}
                    </span>
                  </div>

                  <SleepStageBar session={latestSleep} />

                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ marginTop: 10, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12.5 }}
                    onClick={() => {
                      onClose()
                      onDiscussInChat(buildSleepChatMessage(latestSleep))
                    }}
                  >
                    <MessageCircle size={14} /> 讓 {petName} 聊聊昨晚睡眠
                  </button>
                </div>
              )}

              {recent7.length > 0 && (
                <div className="field-group">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                    <span className="field-label">近 7 次睡眠趨勢</span>
                    <span className="field-hint">平均 {formatSleepDuration(avgSleepMin)}</span>
                  </div>
                  <div className="sleep-bars">
                    {recent7.map((s) => {
                      const pct = Math.max(18, Math.min(100, Math.round((s.durationMin / 600) * 100)))
                      return (
                        <div key={s.id} className="sleep-bar-col">
                          <span className="sleep-bar-val">{(s.durationMin / 60).toFixed(1)}h</span>
                          <div className="sleep-bar-track">
                            <div className="sleep-bar-fill" style={{ height: `${pct}%` }} />
                          </div>
                          <span className="sleep-bar-day">{formatDayShort(s.endTimeMs)}</span>
                        </div>
                      )
                    })}
                  </div>
                  <div className="memory-list" style={{ marginTop: 6 }}>
                    {sleep.sessions.slice(0, 6).map((s) => (
                      <div key={s.id} className="memory-item" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>
                              {formatDayShort(s.endTimeMs)} · {formatSleepDuration(s.durationMin)} · {s.score} 分
                            </div>
                            <div className="field-hint">
                              {formatTimeHHMM(s.startTimeMs)}–{formatTimeHHMM(s.endTimeMs)} · {getSleepSourceDisplay(s)}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="memory-del-btn"
                            onClick={() => onDeleteSleepSession(s.id)}
                            aria-label="刪除此筆睡眠紀錄"
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                        <SleepStageBar session={s} />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="field-group">
                <span className="field-label">睡前白噪音（即時播放）</span>
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                  {(
                    [
                      ['off', '🔇 關閉'],
                      ['rain', '🌧️ 細雨'],
                      ['ocean', '🌊 微浪'],
                      ['fireplace', '🔥 微火'],
                      ['cozy', '🌙 暖音'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={`chip-opt ${activeSound === id ? 'selected' : ''}`}
                      onClick={() => onChangeSound(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {activeSound !== 'off' && (
                  <input
                    type="range"
                    min={0.05}
                    max={0.85}
                    step={0.05}
                    value={soundVolume}
                    onChange={(e) => onChangeSoundVolume(Number(e.target.value))}
                    aria-label="白噪音音量"
                    style={{ marginTop: 6 }}
                  />
                )}
              </div>
            </div>
          )}

          {tab === 'focus' && (
            <div className="care-section">
              <div className="seg-tabs">
                <button
                  type="button"
                  className={`seg-tab ${pomoPhase === 'focus' ? 'active' : ''}`}
                  onClick={() => onTogglePomoPhase('focus')}
                  disabled={pomoRunning}
                >
                  🍅 專注模式
                </button>
                <button
                  type="button"
                  className={`seg-tab ${pomoPhase === 'break' ? 'active' : ''}`}
                  onClick={() => onTogglePomoPhase('break')}
                  disabled={pomoRunning}
                >
                  ☕ 短休息 ({pomodoro.breakPresetMin ?? 5}m)
                </button>
              </div>

              <div className="pomo-clock-card">
                <div className="pomo-ring-wrap">
                  <svg viewBox="0 0 152 152" className="pomo-ring-svg" aria-hidden="true">
                    <circle cx="76" cy="76" r={ringRadius} className="pomo-ring-bg" />
                    <circle
                      cx="76"
                      cy="76"
                      r={ringRadius}
                      className={`pomo-ring-fg ${pomoPhase === 'break' ? 'is-break' : ''}`}
                      strokeDasharray={ringCircumference}
                      strokeDashoffset={ringOffset}
                    />
                  </svg>
                  <div className="pomo-ring-center">
                    <div className="pomo-time">{formatMMSS(pomoSecondsLeft)}</div>
                    <div className="pomo-phase-tag">
                      {pomoPhase === 'break' ? '短休息中' : pomoRunning ? '專注陪伴中' : '準備開始'}
                    </div>
                  </div>
                </div>

                <div className="field-hint" style={{ marginTop: 6 }}>
                  今日完成 <strong>{pomodoro.todaySessions}</strong> 次（{pomodoro.todayMinutes} 分）
                  {(pomodoro.streakDays ?? 0) > 0 && (
                    <span className="streak-pill" style={{ marginLeft: 6 }}>
                      <Flame size={11} /> 連續 {pomodoro.streakDays} 天
                    </span>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginTop: 12, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={onStartPausePomo}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    {pomoRunning ? <Pause size={15} /> : <Play size={15} />}
                    {pomoRunning ? '暫停' : pomoPhase === 'break' ? '開始休息' : '開始陪讀'}
                  </button>
                  {pomoRunning && pomoPhase === 'focus' && pomoElapsedSec >= 60 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={onEarlyCompletePomo}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    >
                      <CheckCircle2 size={14} /> 提早完工
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={onResetPomo}
                    aria-label="重設時間"
                  >
                    <RotateCcw size={15} />
                  </button>
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">這次要專心做什麼</span>
                <input
                  className="text-input"
                  value={pomoTaskLabel}
                  onChange={(e) => onChangePomoTaskLabel(e.target.value)}
                  placeholder="輸入任務名稱，例如：寫專案、背單字"
                  maxLength={20}
                />
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginTop: 4 }}>
                  {POMO_TASK_PRESETS.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      className={`chip-opt ${pomoTaskLabel === tag ? 'selected' : ''}`}
                      style={{ fontSize: 11.5, padding: '5px 4px' }}
                      onClick={() => onChangePomoTaskLabel(tag)}
                    >
                      {tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">專注時長</span>
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                  {[15, 25, 45, 60].map((min) => (
                    <button
                      key={min}
                      type="button"
                      className={`chip-opt ${pomodoro.focusPresetMin === min ? 'selected' : ''}`}
                      onClick={() => onSelectPomoMinutes(min)}
                      disabled={pomoRunning}
                    >
                      {min} 分
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">短休息時長</span>
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                  {[5, 10, 15].map((min) => (
                    <button
                      key={min}
                      type="button"
                      className={`chip-opt ${(pomodoro.breakPresetMin ?? 5) === min ? 'selected' : ''}`}
                      onClick={() => onSelectBreakMinutes(min)}
                      disabled={pomoRunning}
                    >
                      {min} 分
                    </button>
                  ))}
                </div>
              </div>

              {(pomodoro.logs ?? []).length > 0 && (
                <div className="field-group">
                  <span className="field-label">今日專注紀錄</span>
                  <div className="memory-list">
                    {(pomodoro.logs ?? []).slice(0, 5).map((item) => (
                      <div key={item.id} className="memory-item">
                        <span>🍅 {item.label}</span>
                        <span className="field-hint">
                          {item.minutes} 分 · {formatTimeHHMM(item.completedAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ marginTop: 8, width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                    onClick={() => {
                      onClose()
                      onDiscussInChat(
                        `我今天已經完成 ${pomodoro.todaySessions} 次番茄鐘（共 ${pomodoro.todayMinutes} 分鐘），剛剛做完「${pomodoro.logs?.[0]?.label ?? '專注'}」啦！`
                      )
                    }}
                  >
                    <MessageCircle size={14} /> 跟 {petName} 聊聊今天的專注成果
                  </button>
                </div>
              )}
            </div>
          )}

          {tab === 'water' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div className={`water-sphere ${waterSplash ? 'splash' : ''}`}>
                  <div className="water-fill" style={{ height: `${Math.max(8, waterPct)}%` }}>
                    <div className="water-wave wave1" />
                    <div className="water-wave wave2" />
                  </div>
                  <div className="water-sphere-text">
                    <div className="water-sphere-pct">{waterPct}%</div>
                    <div className="water-sphere-ml">
                      {hydration.todayMl} / {hydration.goalMl} ml
                    </div>
                  </div>
                </div>

                <div className="field-hint" style={{ marginTop: 10 }}>
                  今天喝了 <strong>{hydration.cupsToday}</strong> 次
                  {(hydration.streakDays ?? 0) > 0 && (
                    <span className="streak-pill" style={{ marginLeft: 6 }}>
                      <Flame size={11} /> 連續達標 {hydration.streakDays} 天
                    </span>
                  )}
                </div>
              </div>

              <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
                {DRINK_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={preset.ml === 250 ? 'btn-primary' : 'btn-secondary'}
                    onClick={() => triggerWaterLog(preset.ml, preset.label)}
                  >
                    {preset.emoji} {preset.label} +{preset.ml}ml
                  </button>
                ))}
              </div>

              {hydration.todayMl > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: '100%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12.5 }}
                  onClick={onUndoWater}
                >
                  <Undo2 size={13} /> 撤回上一杯
                </button>
              )}

              <div className="field-group">
                <span className="field-label">每日飲水目標</span>
                <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
                  {WATER_GOAL_PRESETS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      className={`chip-opt ${hydration.goalMl === g ? 'selected' : ''}`}
                      onClick={() => onChangeWaterGoal(g)}
                    >
                      {g}ml
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">近 7 天喝水紀錄</span>
                <div className="sleep-bars">
                  {water7Days.map((bar) => (
                    <div key={bar.dateKey} className="sleep-bar-col">
                      <span className="sleep-bar-val">
                        {bar.ml >= 1000 ? `${(bar.ml / 1000).toFixed(1)}L` : `${bar.ml}`}
                      </span>
                      <div className="sleep-bar-track">
                        <div
                          className={`sleep-bar-fill water-bar ${bar.reached ? 'reached' : ''}`}
                          style={{ height: `${Math.max(8, bar.pct)}%` }}
                        />
                      </div>
                      <span className="sleep-bar-day">{bar.dayLabel}</span>
                    </div>
                  ))}
                </div>
              </div>

              {(hydration.logs ?? []).length > 0 && (
                <div className="field-group">
                  <span className="field-label">今日飲水明細</span>
                  <div className="memory-list">
                    {(hydration.logs ?? []).slice(0, 6).map((log) => (
                      <div key={log.id} className="memory-item">
                        <span>💧 {log.label} (+{log.ml} ml)</span>
                        <span className="field-hint">{formatTimeHHMM(log.timestamp)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'weather' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                {weather.current ? (
                  <>
                    <div style={{ fontSize: 32, lineHeight: 1.2 }}>
                      {weather.current.emoji} {Math.round(weather.current.temperatureC)}°C
                    </div>
                    <div style={{ fontWeight: 700, marginTop: 4 }}>
                      {weather.current.city} · {weather.current.conditionLabel}
                    </div>
                    <div className="weather-metrics-row">
                      <span>體感 {Math.round(weather.current.apparentC ?? weather.current.temperatureC)}°C</span>
                      {typeof weather.current.humidityPct === 'number' && (
                        <span>濕度 {weather.current.humidityPct}%</span>
                      )}
                      <span>降雨 {weather.current.precipProbPct}%</span>
                    </div>
                    <div className="field-hint" style={{ marginTop: 6 }}>
                      {weather.current.source === 'gps'
                        ? '📍 GPS 定位'
                        : weather.current.source === 'ip'
                          ? '🌐 IP 自動定位'
                          : '📌 手動城市'}{' '}
                      · {formatRelativeUpdated(weather.current.updatedAt)}
                    </div>
                    <div className="weather-pet-tip">
                      🐾 {petName}：{getWeatherPetTip(bond, weather.current)}
                    </div>
                  </>
                ) : (
                  <div className="field-hint">還沒感應目前天氣，點下方按鈕定位或搜尋城市即可。</div>
                )}

                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={onRefreshWeatherGps}
                  disabled={isRefreshingWeather}
                >
                  <RefreshCw size={14} className={isRefreshingWeather ? 'spin-icon' : ''} />
                  {isRefreshingWeather ? '感應中…' : '自動定位更新天氣'}
                </button>
              </div>

              {/* Global City Search */}
              <div className="field-group">
                <span className="field-label">搜尋全球任意城市</span>
                <form className="memory-add-row" onSubmit={(e) => void handleCitySearch(e)}>
                  <input
                    className="text-input"
                    value={cityQuery}
                    onChange={(e) => setCityQuery(e.target.value)}
                    placeholder="例如：嘉義、宜蘭、東京、京都、倫敦"
                    maxLength={24}
                  />
                  <button type="submit" className="btn-secondary" disabled={searchingCity} aria-label="搜尋城市">
                    <Search size={15} />
                  </button>
                </form>
                {cityResults.length > 0 && (
                  <div className="memory-list" style={{ marginTop: 6 }}>
                    {cityResults.map((c, idx) => (
                      <button
                        key={`${c.name}_${idx}`}
                        type="button"
                        className="memory-item city-hit-btn"
                        onClick={() => {
                          onSelectCity(c.name, { lat: c.lat, lon: c.lon })
                          setCityResults([])
                          setCityQuery('')
                        }}
                      >
                        <span style={{ fontWeight: 600 }}>{c.name}</span>
                        <span className="field-hint">
                          {[c.admin, c.country].filter(Boolean).join(' · ')}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="field-group">
                <span className="field-label">快速切換台灣城市</span>
                <div className="chip-grid">
                  {TAIWAN_CITIES.map((c) => (
                    <button
                      key={c.name}
                      type="button"
                      className={`chip-opt ${weather.current?.city === c.name ? 'selected' : ''}`}
                      onClick={() => onSelectCity(c.name)}
                      disabled={isRefreshingWeather}
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">舞台小配件</span>
                <div className="chip-grid">
                  {(
                    [
                      ['auto', '✨ 跟隨天氣'],
                      ['umbrella', '☂️ 透明雨傘'],
                      ['sunglasses', '🕶️ 小墨鏡'],
                      ['none', '不戴配件'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`chip-opt ${weather.accessoryMode === mode ? 'selected' : ''}`}
                      onClick={() => onChangeAccessoryMode(mode)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {tab === 'gomoku' && (
            <div className="care-section">
              <div className="seg-tabs">
                <button
                  type="button"
                  className={`seg-tab ${boardGame === 'gomoku' ? 'active' : ''}`}
                  onClick={() => setBoardGame('gomoku')}
                >
                  ⚫ 五子棋
                </button>
                <button
                  type="button"
                  className={`seg-tab ${boardGame === 'chess' ? 'active' : ''}`}
                  onClick={() => setBoardGame('chess')}
                >
                  ♟️ 西洋棋
                </button>
              </div>

              <Suspense
                fallback={
                  <div className="quota-card" style={{ textAlign: 'center', padding: '24px 12px' }}>
                    棋盤準備中…
                  </div>
                }
              >
                {boardGame === 'gomoku' ? (
                  <GomokuBoard
                    petName={petName}
                    bond={bond}
                    stats={gomokuStats}
                    onPetReact={onGomokuReact}
                    onGameComplete={onGomokuComplete}
                    onDiscussGame={(msg) => {
                      onClose()
                      onDiscussInChat(msg)
                    }}
                  />
                ) : (
                  <ChessBoard
                    petName={petName}
                    stats={chessStats}
                    onPetReact={onGomokuReact}
                    onGameComplete={onChessComplete}
                    onDiscussGame={(msg) => {
                      onClose()
                      onDiscussInChat(msg)
                    }}
                  />
                )}
              </Suspense>
            </div>
          )}
          </div>
        </div>
      </div>
    </section>
  )
})
