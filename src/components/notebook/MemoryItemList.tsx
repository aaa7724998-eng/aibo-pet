import { ChevronDown, ChevronRight, Pin, Star, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { isStaleEpisode } from '../../services/hippocampus'
import { inferMemoryCategory, MEMORY_CATEGORY_META } from '../../services/memoryObserver'
import type { computePetInnerDesire } from '../../services/petSelfEngine'
import type { ChatTurn, MemoryNote, MemorySubject } from '../../types/pet'

type PetInnerDesire = NonNullable<ReturnType<typeof computePetInnerDesire>>

export function PetInnerDesireBox({
  petName,
  innerDesire,
}: {
  petName: string
  innerDesire: PetInnerDesire
}) {
  return (
    <div
      style={{
        marginTop: 8,
        padding: '10px 12px',
        borderRadius: 12,
        background: 'var(--bg-soft)',
        border: '1px solid var(--border-soft, var(--border))',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>
        ✨ 她此刻的小念頭（{petName} 當下體感與喜好）
      </div>
      <div style={{ fontSize: 12, color: 'var(--ink)', lineHeight: 1.45 }}>
        <div>
          {innerDesire.foodCraving.emoji}{' '}
          <strong>{innerDesire.foodCraving.origin === 'memory' ? '記憶嘴饞：' : '味覺傾向：'}</strong>
          {innerDesire.foodCraving.title}
          <span className="field-hint"> · {innerDesire.foodCraving.reason}</span>
        </div>
        <div style={{ marginTop: 3 }}>
          {innerDesire.activityUrge.emoji}{' '}
          <strong>
            {innerDesire.activityUrge.origin === 'wish'
              ? '願望惦記：'
              : innerDesire.activityUrge.origin === 'memory'
                ? '記憶心願：'
                : '心情衝動：'}
          </strong>
          {innerDesire.activityUrge.title}
          <span className="field-hint"> · {innerDesire.activityUrge.reason}</span>
        </div>
      </div>
    </div>
  )
}

export function CorePromotionBanner({
  candidates,
  activeSubject,
  petName,
  onPromoteToCore,
}: {
  candidates: MemoryNote[]
  activeSubject: MemorySubject
  petName: string
  onPromoteToCore: (id: string) => void
}) {
  if (candidates.length === 0) return null
  return (
    <section
      role="region"
      aria-label="建議收進核心記憶"
      style={{
        marginTop: 8,
        padding: '9px 11px',
        borderRadius: 12,
        background: 'var(--bg-soft)',
        border: '1px solid var(--border-soft, var(--border))',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink)' }}>
        {activeSubject === 'owner'
          ? '✨ 穩定的個人特質（一鍵收進核心）'
          : `✨ ${petName} 穩定的小喜好（一鍵收進核心）`}
      </div>
      {candidates.map((m) => {
        const cat = m.category ?? inferMemoryCategory(m.text)
        const meta = MEMORY_CATEGORY_META[cat]
        return (
          <div
            key={m.id}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
              fontSize: 12,
              lineHeight: 1.4,
            }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              {meta.emoji} {m.text}
            </span>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: 11, padding: '3px 8px', flexShrink: 0 }}
              onClick={() => onPromoteToCore(m.id)}
            >
              📌 收進核心
            </button>
          </div>
        )
      })}
    </section>
  )
}

function MemoryNoteCard({
  memory: m,
  developerMode,
  onToggleMemoryTier,
  onDeleteMemory,
}: {
  memory: MemoryNote
  developerMode: boolean
  onToggleMemoryTier: (id: string) => void
  onDeleteMemory: (id: string) => void
}) {
  const cat = m.category ?? inferMemoryCategory(m.text)
  const meta = MEMORY_CATEGORY_META[cat]
  const isCore = m.tier === 'core' || (m.tier === undefined && m.source === 'manual')
  const hasVec = Array.isArray(m.embedding) && m.embedding.length > 0
  const linkCount = m.links?.length ?? 0
  const reinforceCount = m.reinforcements ?? 1
  const isActiveLoop = Boolean(m.openLoopDueAt && !m.openLoopResolvedAt && !m.supersededById)
  const isSuperseded = Boolean(m.supersededById)
  return (
    <div
      className="memory-item"
      style={isSuperseded ? { opacity: 0.58 } : undefined}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="mem-meta-row">
          <span className="mem-badge">
            {meta.emoji} {meta.label}
          </span>
          <span className={`mem-tier-tag ${isCore ? 'core' : 'archival'}`}>
            {isCore ? '📌 核心' : developerMode ? '🗄️ 海馬迴' : '🗄️ 封存'}
          </span>
          {hasVec && (
            <span className="mem-vec-tag" title="已建立語義向量">
              🧠
            </span>
          )}
          {reinforceCount >= 2 && (
            <span className="mem-vec-tag" title={`重複強化 ${reinforceCount} 次，已固化穩定記憶`}>
              ×{reinforceCount}
            </span>
          )}
          {linkCount > 0 && (
            <span className="mem-vec-tag" title={`已連結 ${linkCount} 條關聯記憶`}>
              🔗 {linkCount}
            </span>
          )}
          {isActiveLoop && (
            <span className="mem-vec-tag" title="時間到了會順口關心">
              🔔 惦記中
            </span>
          )}
          {isSuperseded && (
            <span className="mem-vec-tag" title="已有較新狀態取代這條紀錄">
              歷史
            </span>
          )}
        </div>
        <div
          style={{
            marginTop: 3,
            lineHeight: 1.45,
            textDecoration: isSuperseded ? 'line-through' : undefined,
          }}
        >
          {m.text}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
        <button
          type="button"
          className={`memory-del-btn ${isCore ? 'pinned' : ''}`}
          onClick={() => onToggleMemoryTier(m.id)}
          title={isCore ? '移至封存' : '釘選為核心記憶'}
          aria-label={isCore ? '移至海馬迴封存' : '釘選為核心記憶'}
        >
          <Pin size={13} />
        </button>
        <button
          type="button"
          className="memory-del-btn"
          onClick={() => onDeleteMemory(m.id)}
          aria-label="刪除這條記憶"
        >
          <Trash2 size={14} />
        </button>
      </div>
    </div>
  )
}

export function MemoryNoteList({
  memories,
  scopedCount,
  activeSubject,
  developerMode,
  onToggleMemoryTier,
  onDeleteMemory,
}: {
  memories: MemoryNote[]
  scopedCount: number
  activeSubject: MemorySubject
  developerMode: boolean
  onToggleMemoryTier: (id: string) => void
  onDeleteMemory: (id: string) => void
}) {
  const [showFolded, setShowFolded] = useState(false)
  const [nowMs] = useState(() => Date.now())
  const { activeMemories, foldedMemories } = useMemo(() => {
    const active: MemoryNote[] = []
    const folded: MemoryNote[] = []
    for (const m of memories) {
      const isFoldable =
        Boolean(m.supersededById) ||
        (m.source !== 'manual' && m.tier !== 'core' && isStaleEpisode(m, nowMs))
      if (isFoldable) folded.push(m)
      else active.push(m)
    }
    return { activeMemories: active, foldedMemories: folded }
  }, [memories, nowMs])

  if (memories.length === 0) {
    return (
      <p className="field-hint" style={{ marginTop: 8 }}>
        {scopedCount === 0
          ? activeSubject === 'owner'
            ? '目前還是空白的，多跟她聊聊生活或喜好，她會悄悄記在這裡。'
            : '目前她還沒記下關於自己的小事，聊幾句或點「從對話重建她的記憶」就能把她說過的話算回來。'
          : '這個分類下還沒有記憶喔。'}
      </p>
    )
  }

  const effectiveShowFolded = showFolded || activeMemories.length === 0

  return (
    <>
      {activeMemories.length > 0 && (
        <div className="memory-list" style={{ marginTop: 8 }}>
          {activeMemories.map((m) => (
            <MemoryNoteCard
              key={m.id}
              memory={m}
              developerMode={developerMode}
              onToggleMemoryTier={onToggleMemoryTier}
              onDeleteMemory={onDeleteMemory}
            />
          ))}
        </div>
      )}
      {foldedMemories.length > 0 && (
        <div style={{ marginTop: 8 }}>
          <button
            type="button"
            className="btn-secondary"
            aria-expanded={effectiveShowFolded}
            style={{
              width: '100%',
              fontSize: 11.5,
              padding: '6px 10px',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
            onClick={() => setShowFolded((v) => !v)}
          >
            <span>📦 過往記事與歷史紀錄（{foldedMemories.length} 條）</span>
            {effectiveShowFolded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          {effectiveShowFolded && (
            <div className="memory-list" style={{ marginTop: 6 }}>
              {foldedMemories.map((m) => (
                <MemoryNoteCard
                  key={m.id}
                  memory={m}
                  developerMode={developerMode}
                  onToggleMemoryTier={onToggleMemoryTier}
                  onDeleteMemory={onDeleteMemory}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </>
  )
}

export function LikedVoiceList({
  likedTurns,
  onToggleLikeTurn,
}: {
  likedTurns: ChatTurn[]
  onToggleLikeTurn: (turnId: string) => void
}) {
  return (
    <div className="field-group">
      <div className="field-label">
        <Star size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
        你喜歡的說話語氣（{likedTurns.length}）
      </div>
      <div className="field-hint">
        在聊天泡泡旁按 ☆ 收藏她自然可愛的回覆，系統會用最新 2 組悄悄取代預設範例，讓她越聊越對味。
      </div>
      {likedTurns.length === 0 ? (
        <p className="field-hint" style={{ marginTop: 6 }}>
          還沒收藏過回覆；遇到覺得很自然的句子時，可以按旁邊的 ☆ 記下來。
        </p>
      ) : (
        <div className="memory-list" style={{ marginTop: 8 }}>
          {likedTurns.slice(-6).reverse().map((t) => (
            <div key={t.id} className="memory-item">
              <span>「{t.bubbles.join(' / ')}」</span>
              <button
                type="button"
                className="memory-del-btn"
                onClick={() => onToggleLikeTurn(t.id)}
                aria-label="取消語氣收藏"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
