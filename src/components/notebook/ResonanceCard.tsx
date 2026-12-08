import { Sparkles } from 'lucide-react'
import { useMemo } from 'react'
import { evaluateProactiveEmergence } from '../../services/resonanceField'
import type { PetAppState } from '../../types/pet'

interface ResonanceCardProps {
  appState: PetAppState
  developerMode?: boolean
  onTriggerProactiveChat?: () => void
}

const DIM_META = [
  { key: 'energy', label: '活力', bipolar: true },
  { key: 'mood', label: '暖度', bipolar: true },
  { key: 'careNeed', label: '關懷', bipolar: false },
  { key: 'focus', label: '專注', bipolar: false },
  { key: 'curiosity', label: '好奇', bipolar: false },
  { key: 'socialPull', label: '想聊', bipolar: false },
] as const

const KIND_BADGE: Record<string, string> = {
  open_loop: '🔔 懸念',
  telemetry: '🌡️ 近況',
  memory: '🧠 記憶',
  wish: '🌠 願望',
  postcard: '📮 外出',
  diary: '📔 手帳',
  desire: '💭 小念頭',
}

export function ResonanceCard({
  appState,
  developerMode = false,
  onTriggerProactiveChat,
}: ResonanceCardProps) {
  const emergence = useMemo(
    () => evaluateProactiveEmergence({ state: appState }),
    [appState]
  )

  const form = appState.resonance?.emaForm ?? emergence.ambientForm
  const pressurePct = Math.round(emergence.pressure * 100)
  const thresholdPct = Math.round(emergence.threshold * 100)

  const statusText = emergence.shouldFire
    ? '心裡正冒出一個小念頭，隨時想找你聊幾句'
    : emergence.blockedReason === 'waiting_for_user_reply'
      ? '上次主動開話題還沒收到回覆，安靜等你中'
      : emergence.blockedReason === 'global_cooldown'
        ? '剛主動聊過不久，安靜陪你休息中'
        : emergence.blockedReason === 'too_recent_chat'
          ? '剛剛才聊完，乖乖在旁邊趴著'
          : '目前沒有特別迫切的念頭，安靜陪伴中'

  if (!developerMode) {
    return (
      <div
        className="field-group"
        style={{
          padding: '12px 13px',
          borderRadius: 14,
          background: 'var(--bg-card)',
          border: '1px solid var(--border-soft)',
        }}
      >
        <div className="field-label" style={{ margin: 0 }}>
          ✨ {appState.pet.name} 此刻的小狀態
        </div>
        <div className="field-hint" style={{ marginTop: 4 }}>
          {statusText}
        </div>
        {onTriggerProactiveChat && emergence.topAtoms.length > 0 && (
          <button
            type="button"
            className="btn-secondary"
            style={{
              marginTop: 10,
              fontSize: 12,
              padding: '6px 10px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 5,
            }}
            onClick={onTriggerProactiveChat}
          >
            <Sparkles size={13} /> 讓她主動找你聊幾句
          </button>
        )}
      </div>
    )
  }

  return (
    <div
      className="field-group"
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
          ✨ 心智共振場（8 維形態）
        </div>
        <span className="field-hint">
          浮現張力 {pressurePct}% / 門檻 {thresholdPct}%
        </span>
      </div>
      <div className="field-hint" style={{ marginTop: 3 }}>
        {statusText}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
          gap: '6px 10px',
          marginTop: 9,
        }}
      >
        {DIM_META.map((dim) => {
          const raw = form[dim.key]
          const pct = dim.bipolar ? Math.round(((raw + 1) / 2) * 100) : Math.round(raw * 100)
          return (
            <div key={dim.key}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 11,
                  color: 'var(--ink-muted)',
                  marginBottom: 2,
                }}
              >
                <span>{dim.label}</span>
                <span>{pct}%</span>
              </div>
              <div
                style={{
                  height: 5,
                  borderRadius: 999,
                  background: 'var(--border-soft)',
                  overflow: 'hidden',
                }}
              >
                <div
                  style={{
                    width: `${Math.max(4, Math.min(100, pct))}%`,
                    height: '100%',
                    borderRadius: 999,
                    background: 'var(--accent)',
                  }}
                />
              </div>
            </div>
          )
        })}
      </div>

      {emergence.topAtoms.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>此刻腦海裡發亮的念頭：</span>
          {emergence.topAtoms.slice(0, 3).map((hit) => (
            <div
              key={hit.atom.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                padding: '4px 8px',
                borderRadius: 8,
                background: 'var(--bg-page)',
                opacity: hit.atom.inRefractory ? 0.55 : 1,
              }}
            >
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {KIND_BADGE[hit.atom.kind] ?? '•'} {hit.atom.label}
              </span>
              <span style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
                {Math.round(hit.score * 100)}%
              </span>
            </div>
          ))}
        </div>
      )}

      {onTriggerProactiveChat && emergence.topAtoms.length > 0 && (
        <button
          type="button"
          className="btn-secondary"
          style={{
            marginTop: 10,
            fontSize: 12,
            padding: '6px 10px',
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
          }}
          onClick={onTriggerProactiveChat}
        >
          <Sparkles size={13} /> 讓她依現在的共振主動開個話題
        </button>
      )}
    </div>
  )
}
