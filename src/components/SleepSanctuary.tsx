import { Activity, Moon, Sun, Volume2, VolumeX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { petSleepAudio } from '../services/sleepAudio'
import {
  getSleepSensorLiveStatus,
  type SleepSensorLiveStatus,
} from '../services/sleepSensorBridge'
import { formatElapsedClock, getBedtimePetLine } from '../services/sleepService'
import type { SoundscapeId } from '../types/pet'

interface SleepSanctuaryProps {
  petName: string
  bond: number
  sleepStartedAt: number
  activeSound: SoundscapeId
  soundVolume: number
  onChangeSound: (id: SoundscapeId) => void
  onChangeSoundVolume: (vol: number) => void
  onWakeUp: () => void
}

const FADE_OPTIONS = [
  { min: 15, label: '15 分後淡出' },
  { min: 30, label: '30 分後淡出' },
  { min: 60, label: '60 分後淡出' },
  { min: 0, label: '持續播放' },
]

export function SleepSanctuary({
  petName,
  bond,
  sleepStartedAt,
  activeSound,
  soundVolume,
  onChangeSound,
  onChangeSoundVolume,
  onWakeUp,
}: SleepSanctuaryProps) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [fadeMin, setFadeMin] = useState(30)
  const [sensorStatus, setSensorStatus] = useState<SleepSensorLiveStatus | null>(null)

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    let cancelled = false
    const poll = () => {
      void getSleepSensorLiveStatus().then((st) => {
        if (!cancelled) setSensorStatus(st)
      })
    }
    poll()
    const id = window.setInterval(poll, 15_000)
    return () => {
      cancelled = true
      window.clearInterval(id)
    }
  }, [])

  // Gentle 3-second audio fade-out after selected minutes
  useEffect(() => {
    if (activeSound === 'off' || fadeMin <= 0) return
    const timer = window.setTimeout(() => {
      petSleepAudio.fadeOutAndStop(3.0, () => {
        onChangeSound('off')
      })
    }, fadeMin * 60_000)
    return () => window.clearTimeout(timer)
  }, [activeSound, fadeMin, onChangeSound])

  const clockStr = new Date(nowMs).toLocaleTimeString('zh-TW', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const elapsedStr = formatElapsedClock(Math.max(0, nowMs - sleepStartedAt))
  const bedtimeLine = getBedtimePetLine(bond)

  return (
    <div className="sleep-sanctuary" role="dialog" aria-label="陪睡模式">
      <div className="sanctuary-inner">
        <span className="sanctuary-badge">
          <Moon size={13} /> {petName} 正在陪你睡覺
        </span>

        <div className="sanctuary-clock">{clockStr}</div>
        <div className="sanctuary-elapsed">已安靜陪伴 {elapsedStr}</div>

        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            fontSize: 11.5,
            opacity: 0.72,
            marginTop: 4,
          }}
        >
          <Activity size={12} />
          <span>
            {sensorStatus?.running
              ? sensorStatus.epochCount >= 5 && sensorStatus.latestLevel < 1.0
                ? '目前放置平穩無翻身訊號 · 醒來將誠實記為陪睡時長（移至床墊角邊可測翻身）'
                : sensorStatus.epochCount > 0
                  ? `翻身感測運作中（已記錄 ${sensorStatus.epochCount} 分鐘 · 放床墊邊角）`
                  : '翻身感測運作中 · 放床墊邊角（勿壓枕頭下）'
              : '陪睡時長計時中 · 放床墊邊角可輔助估算深淺眠'}
          </span>
        </div>

        <div className="sanctuary-pet-wrap">
          <div className="sanctuary-halo" />
          <img src="./models/ug/icon.png" alt={petName} className="sanctuary-avatar" />
        </div>

        <p className="sanctuary-line">{bedtimeLine}</p>

        <div className="sanctuary-audio-box">
          <div className="sanctuary-sound-row">
            {(
              [
                ['off', '靜音'],
                ['rain', '🌧️ 細雨'],
                ['ocean', '🌊 微浪'],
                ['fireplace', '🔥 微火'],
                ['cozy', '🌙 暖音'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`sanctuary-chip ${activeSound === id ? 'active' : ''}`}
                onClick={() => onChangeSound(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {activeSound !== 'off' && (
            <>
              <div className="sanctuary-vol-row">
                {soundVolume <= 0.05 ? <VolumeX size={14} /> : <Volume2 size={14} />}
                <input
                  type="range"
                  min={0.05}
                  max={0.85}
                  step={0.05}
                  value={soundVolume}
                  onChange={(e) => onChangeSoundVolume(Number(e.target.value))}
                  aria-label="白噪音音量"
                  style={{ flex: 1 }}
                />
              </div>
              <div className="sanctuary-sound-row">
                {FADE_OPTIONS.map((opt) => (
                  <button
                    key={opt.min}
                    type="button"
                    className={`sanctuary-chip small ${fadeMin === opt.min ? 'active' : ''}`}
                    onClick={() => setFadeMin(opt.min)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>

        <button type="button" className="sanctuary-wake-btn" onClick={onWakeUp}>
          <Sun size={16} /> 我醒來了
        </button>
      </div>
    </div>
  )
}
