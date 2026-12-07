import { Flame, Undo2 } from 'lucide-react'
import { memo, useMemo, useState } from 'react'
import { DRINK_PRESETS, getLast7DaysWater, WATER_GOAL_PRESETS } from '../../services/companionCare'
import type { HydrationState } from '../../types/pet'
import { formatTimeHHMM, getWaterPct } from './helpers'

export interface WaterPanelProps {
  hydration: HydrationState
  onLogWater: (ml: number, label: string) => void
  onUndoWater: () => void
  onChangeWaterGoal: (goalMl: number) => void
}

export const WaterPanel = memo(function WaterPanel({
  hydration,
  onLogWater,
  onUndoWater,
  onChangeWaterGoal,
}: WaterPanelProps) {
  const [waterSplash, setWaterSplash] = useState(false)
  const water7Days = useMemo(() => getLast7DaysWater(hydration), [hydration])
  const waterPct = getWaterPct(hydration.todayMl, hydration.goalMl)

  const triggerWaterLog = (ml: number, label: string) => {
    setWaterSplash(true)
    window.setTimeout(() => setWaterSplash(false), 680)
    onLogWater(ml, label)
  }

  return (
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
  )
})
