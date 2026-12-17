import { useState } from 'react'
import { DAILY_BOND_MAX_CAP, getAnniversaryStatus } from '../../services/bondProgression'
import { getLocalDateKey } from '../../services/storage'
import type { DailyActivityLog, PetProfile } from '../../types/pet'

interface BondMilestoneCardProps {
  pet: PetProfile
  dailyLogs?: Record<string, DailyActivityLog>
  memoriesCount: number
  diaryCount: number
  postcardCount: number
  developerMode?: boolean
}

export function BondMilestoneCard({
  pet,
  dailyLogs = {},
  memoriesCount,
  diaryCount,
  postcardCount,
  developerMode = false,
}: BondMilestoneCardProps) {
  const [nowMs] = useState(() => Date.now())
  const status = getAnniversaryStatus(pet, { memoriesCount, diaryCount, postcardCount }, nowMs)
  const todayKey = getLocalDateKey(new Date(nowMs))
  const earnedToday = Math.max(0, dailyLogs[todayKey]?.bondEarnedToday ?? 0)

  return (
    <div
      className="field-group"
      role="region"
      aria-label="陪伴里程與紀念日"
      style={{
        padding: '12px 13px',
        borderRadius: 14,
        background: 'var(--bg-card)',
        border: '1px solid var(--border-soft)',
      }}
    >
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 8,
          flexWrap: 'wrap',
        }}
      >
        <div className="field-label" style={{ margin: 0 }}>
          {status.rank.badge} Lv.{status.rank.level} {status.rank.title}
        </div>
        <span className="field-hint">相伴第 {status.days} 天</span>
      </div>

      <div className="field-hint" style={{ marginTop: 3 }}>
        {status.rank.subtitle}
      </div>

      <div
        style={{
          height: 6,
          borderRadius: 999,
          background: 'var(--border-soft)',
          overflow: 'hidden',
          marginTop: 8,
        }}
      >
        <div
          style={{
            width: `${Math.max(4, status.rankProgressPct)}%`,
            height: '100%',
            borderRadius: 999,
            background: 'var(--accent)',
          }}
        />
      </div>

      {status.activeCelebration && (
        <div
          role="status"
          style={{
            marginTop: 9,
            padding: '8px 10px',
            borderRadius: 10,
            background: 'var(--bg-page)',
            border: '1px solid var(--accent)',
            fontSize: 12.5,
            fontWeight: 600,
          }}
        >
          {status.activeCelebration.emoji} {status.activeCelebration.label}！謝謝你這 {status.days} 天的日常陪伴
        </div>
      )}

      {developerMode ? (
        <div className="field-hint" style={{ marginTop: 7 }}>
          今日熟悉度 +{earnedToday}/{DAILY_BOND_MAX_CAP} · 親密值 {Math.max(0, pet.bond)}/{status.rank.nextBond}（{status.rankProgressPct}%）
        </div>
      ) : earnedToday >= DAILY_BOND_MAX_CAP ? (
        <div className="field-hint" style={{ marginTop: 7 }}>
          今天已經變熟很多了，細水長流慢慢來
        </div>
      ) : null}

      <div className="field-hint" style={{ marginTop: 6, lineHeight: 1.5 }}>
        自 {status.firstMetDateLabel} · 聊過 {pet.totalChats} 回 · {memoriesCount} 條記憶 · {diaryCount} 篇手帳 · {postcardCount} 張明信片
        {status.nextMilestone
          ? ` · 距下個紀念日「${status.nextMilestone.label}」還有 ${status.nextMilestone.remainingDays} 天`
          : ''}
      </div>
    </div>
  )
}
