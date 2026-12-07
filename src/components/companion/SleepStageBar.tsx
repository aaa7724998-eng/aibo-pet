import { memo } from 'react'
import { formatStageCompact, hasSleepStages } from '../../services/sleepService'
import type { SleepSession } from '../../types/pet'

export const SleepStageBar = memo(function SleepStageBar({ session }: { session: SleepSession }) {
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
})
