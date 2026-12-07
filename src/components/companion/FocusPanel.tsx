import { CheckCircle2, Flame, MessageCircle, Pause, Play, RotateCcw } from 'lucide-react'
import { memo } from 'react'
import { formatMMSS, POMO_TASK_PRESETS } from '../../services/companionCare'
import type { PomodoroState } from '../../types/pet'
import { formatTimeHHMM } from './helpers'

export interface FocusPanelProps {
  petName: string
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
  onDiscussInChat: (message: string) => void
  onClose: () => void
}

export const FocusPanel = memo(function FocusPanel({
  petName,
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
  onDiscussInChat,
  onClose,
}: FocusPanelProps) {
  const pomoTotalSec =
    (pomoPhase === 'focus' ? pomodoro.focusPresetMin : (pomodoro.breakPresetMin ?? 5)) * 60
  const pomoElapsedSec = Math.max(0, pomoTotalSec - pomoSecondsLeft)
  const pomoProgress = Math.max(0, Math.min(1, pomoSecondsLeft / Math.max(1, pomoTotalSec)))
  const ringRadius = 64
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringOffset = ringCircumference * (1 - pomoProgress)

  return (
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
  )
})
