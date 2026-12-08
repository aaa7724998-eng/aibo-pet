import { FileText, Copy, Heart, Link2, Pin, Plus, Sparkles, Star, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { countMemoryGraphLinks } from '../../services/associativeMemory'
import {
  buildMemoriesMarkdown,
  inferMemoryCategory,
  MEMORY_CATEGORY_META,
} from '../../services/memoryObserver'
import { partitionMemoriesBySubject } from '../../services/memoryPerspective'
import { computePetInnerDesire } from '../../services/petSelfEngine'
import type {
  ChatTurn,
  DiaryEntry,
  MemoryCategory,
  MemoryNote,
  MemorySubject,
  PetAppState,
  PetProfile,
} from '../../types/pet'
import { ALL_CATEGORIES } from './helpers'
import { ResonanceCard } from './ResonanceCard'

export interface MemoryTabProps {
  appState?: PetAppState
  developerMode?: boolean
  pet: PetProfile
  memories: MemoryNote[]
  diary: DiaryEntry[]
  likedTurns: ChatTurn[]
  isBackfillingVectors: boolean
  isConsolidatingMemories?: boolean
  canUseVectorEmbed: boolean
  newNote: string
  setNewNote: (v: string) => void
  newCategory: MemoryCategory
  setNewCategory: (v: MemoryCategory) => void
  catFilter: MemoryCategory | 'all'
  setCatFilter: (v: MemoryCategory | 'all') => void
  onUpdateOwnerName: (name: string) => void
  onUpdatePetName: (name: string) => void
  onAddMemory: (text: string, category?: MemoryCategory, subject?: MemorySubject) => void
  onDeleteMemory: (id: string) => void
  onToggleMemoryTier: (id: string) => void
  onBackfillVectors: () => void
  onConsolidateMemories?: () => void
  onOrganizeMemories?: () => void
  onRebuildMathMemories?: (subject?: MemorySubject) => void
  onTriggerProactiveChat?: () => void
  onExportMarkdown: (filename: string, content: string) => void
  onCopyText: (text: string, successLabel: string) => void
  onToggleLikeTurn: (turnId: string) => void
}

export function MemoryTab({
  appState,
  developerMode = false,
  pet,
  memories,
  diary,
  likedTurns,
  isBackfillingVectors,
  isConsolidatingMemories = false,
  canUseVectorEmbed,
  newNote,
  setNewNote,
  newCategory,
  setNewCategory,
  catFilter,
  setCatFilter,
  onUpdateOwnerName,
  onUpdatePetName,
  onAddMemory,
  onDeleteMemory,
  onToggleMemoryTier,
  onBackfillVectors,
  onConsolidateMemories,
  onOrganizeMemories,
  onRebuildMathMemories,
  onTriggerProactiveChat,
  onExportMarkdown,
  onCopyText,
  onToggleLikeTurn,
}: MemoryTabProps) {
  const [activeSubject, setActiveSubject] = useState<MemorySubject>('owner')
  const { ownerMemories, petMemories } = useMemo(
    () => partitionMemoriesBySubject(memories),
    [memories]
  )
  const scopedMemories = activeSubject === 'owner' ? ownerMemories : petMemories
  const innerDesire = useMemo(
    () => (appState ? computePetInnerDesire(appState) : null),
    [appState]
  )

  const filteredMemories = useMemo(() => {
    if (catFilter === 'all') return scopedMemories
    return scopedMemories.filter((m) => (m.category ?? inferMemoryCategory(m.text)) === catFilter)
  }, [catFilter, scopedMemories])

  const coreCount = scopedMemories.filter((m) => m.tier === 'core' || m.source === 'manual').length
  const vectorizedCount = scopedMemories.filter(
    (m) => Array.isArray(m.embedding) && m.embedding.length > 0
  ).length
  const missingVectorCount = Math.max(0, memories.length - memories.filter((m) => Array.isArray(m.embedding) && m.embedding.length > 0).length)
  const totalLinkCount = useMemo(() => countMemoryGraphLinks(scopedMemories), [scopedMemories])

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean, newCategory, activeSubject)
    setNewNote('')
  }

  return (
    <>
      {appState && (
        <ResonanceCard
          appState={appState}
          developerMode={developerMode}
          onTriggerProactiveChat={onTriggerProactiveChat}
        />
      )}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div className="field-group">
          <label className="field-label" htmlFor="pet-name-input">
            寵物名字
          </label>
          <input
            id="pet-name-input"
            className="text-input"
            value={pet.name}
            onChange={(e) => onUpdatePetName(e.target.value)}
            placeholder="Aibo"
          />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="owner-name-input">
            她怎麼叫你
          </label>
          <input
            id="owner-name-input"
            className="text-input"
            value={pet.ownerName}
            onChange={(e) => onUpdateOwnerName(e.target.value)}
            placeholder="空白就叫你「你」"
          />
        </div>
      </div>

      <div className="field-group">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
          <div className="field-label">
            <Heart size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
            {developerMode ? `海馬迴記憶庫（${memories.length}）` : `記憶小本本（${memories.length}）`}
          </div>
          <span className="field-hint">
            {developerMode
              ? `核心 ${coreCount} · 向量 ${vectorizedCount}/${scopedMemories.length} · 🔗 ${totalLinkCount} 條連結`
              : `已釘選核心 ${coreCount} 條`}
          </span>
        </div>

        {/* Two-block subject switcher: Owner's words vs Pet's words */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: 6,
            marginTop: 8,
            padding: 4,
            borderRadius: 12,
            background: 'var(--bg-soft)',
            border: '1px solid var(--border)',
          }}
        >
          <button
            type="button"
            aria-pressed={activeSubject === 'owner'}
            onClick={() => {
              setActiveSubject('owner')
              setCatFilter('all')
            }}
            style={{
              border: 0,
              borderRadius: 9,
              padding: '7px 8px',
              fontSize: 12,
              fontWeight: activeSubject === 'owner' ? 700 : 500,
              background: activeSubject === 'owner' ? 'var(--surface-card, #fff)' : 'transparent',
              color: activeSubject === 'owner' ? 'var(--ink)' : 'var(--ink-muted)',
              boxShadow: activeSubject === 'owner' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
              cursor: 'pointer',
            }}
          >
            🧑 我的記憶（{ownerMemories.length}）
          </button>
          <button
            type="button"
            aria-pressed={activeSubject === 'pet'}
            onClick={() => {
              setActiveSubject('pet')
              setCatFilter('all')
            }}
            style={{
              border: 0,
              borderRadius: 9,
              padding: '7px 8px',
              fontSize: 12,
              fontWeight: activeSubject === 'pet' ? 700 : 500,
              background: activeSubject === 'pet' ? 'var(--surface-card, #fff)' : 'transparent',
              color: activeSubject === 'pet' ? 'var(--ink)' : 'var(--ink-muted)',
              boxShadow: activeSubject === 'pet' ? '0 1px 4px rgba(0,0,0,0.08)' : 'none',
              cursor: 'pointer',
            }}
          >
            🐱 {pet.name} 的記憶（{petMemories.length}）
          </button>
        </div>

        {activeSubject === 'owner' ? (
          <>
            <div className="field-hint" style={{ marginTop: 6 }}>
              專記你說過的話（主詞都是你）；送給 {pet.name} 時會自動轉換視角，不會再把「我」跟她搞混。點 📌 可釘選為核心。
            </div>

            {/* Utility bar: unified Organize button in normal mode; full engineering controls in developer mode */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {!developerMode ? (
                (onOrganizeMemories || onConsolidateMemories) && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    disabled={isConsolidatingMemories}
                    onClick={onOrganizeMemories ?? onConsolidateMemories}
                  >
                    <Sparkles size={12} />
                    {isConsolidatingMemories ? '整理小本本中…' : '整理小本本'}
                  </button>
                )
              ) : (
                <>
                  {canUseVectorEmbed && missingVectorCount > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      disabled={isBackfillingVectors}
                      onClick={onBackfillVectors}
                    >
                      <Sparkles size={12} />
                      {isBackfillingVectors ? '補建向量中…' : `補建 ${missingVectorCount} 條語義向量`}
                    </button>
                  )}
                  {onRebuildMathMemories && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      onClick={() => onRebuildMathMemories('owner')}
                      title="純數學從現有歷史對話掃描回溯記憶與連結，0 API 消耗"
                    >
                      🧮 從對話重建記憶
                    </button>
                  )}
                  {onConsolidateMemories && ownerMemories.length >= 2 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      disabled={isConsolidatingMemories}
                      onClick={onConsolidateMemories}
                    >
                      <Link2 size={12} />
                      {isConsolidatingMemories ? '整理聯想中…' : '整理海馬迴連結'}
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => {
                  const md = buildMemoriesMarkdown(pet.name, memories, diary)
                  const date = new Date().toISOString().slice(0, 10)
                  onExportMarkdown(`aibo-notebook-${date}.md`, md)
                }}
              >
                <FileText size={12} /> 匯出 Markdown
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                onClick={() => {
                  const md = buildMemoriesMarkdown(pet.name, memories, diary)
                  onCopyText(md, '已複製小本本與手帳內容')
                }}
              >
                <Copy size={12} /> 複製文字
              </button>
            </div>

            {/* Add memory with category (Owner block) */}
            <form className="memory-add-row" onSubmit={handleAdd} style={{ marginTop: 8 }}>
              <select
                className="text-input"
                style={{ width: 88, padding: '8px 6px', fontSize: 12 }}
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                aria-label="記憶分類"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {MEMORY_CATEGORY_META[cat].emoji} {MEMORY_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
              <input
                className="text-input"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="手動記一條關於你的事，例如：喜歡喝無糖拿鐵"
                maxLength={80}
              />
              <button type="submit" className="btn-primary" aria-label="新增記憶">
                <Plus size={15} />
              </button>
            </form>
          </>
        ) : (
          <>
            {innerDesire && (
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
                  ✨ 她此刻的小念頭（{pet.name} 當下體感與喜好）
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
            )}

            <div className="field-hint" style={{ marginTop: 6 }}>
              專記 {pet.name} 自己說過的喜好、嘴饞、小心願與承諾（主詞都是她），與你的記憶完全隔離；點 ☆ 收藏她的話也會加強記住。
            </div>

            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {!developerMode ? (
                (onOrganizeMemories || onConsolidateMemories) && (
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                    disabled={isConsolidatingMemories}
                    onClick={onOrganizeMemories ?? onConsolidateMemories}
                  >
                    <Sparkles size={12} />
                    {isConsolidatingMemories ? '整理小本本中…' : '整理小本本'}
                  </button>
                )
              ) : (
                <>
                  {onRebuildMathMemories && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      onClick={() => onRebuildMathMemories('pet')}
                      title="純數學從現有歷史對話掃描回溯她自己說過的話，0 API 消耗"
                    >
                      🧮 從對話重建她的記憶
                    </button>
                  )}
                  {canUseVectorEmbed && missingVectorCount > 0 && (
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ fontSize: 11.5, padding: '5px 9px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      disabled={isBackfillingVectors}
                      onClick={onBackfillVectors}
                    >
                      <Sparkles size={12} />
                      {isBackfillingVectors ? '補建向量中…' : `補建 ${missingVectorCount} 條語義向量`}
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Add memory with category (Pet block) */}
            <form className="memory-add-row" onSubmit={handleAdd} style={{ marginTop: 8 }}>
              <select
                className="text-input"
                style={{ width: 88, padding: '8px 6px', fontSize: 12 }}
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                aria-label="記憶分類"
              >
                {ALL_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {MEMORY_CATEGORY_META[cat].emoji} {MEMORY_CATEGORY_META[cat].label}
                  </option>
                ))}
              </select>
              <input
                className="text-input"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder={`手動幫 ${pet.name} 記一條她的喜好，例如：最愛吃草莓大福`}
                maxLength={80}
              />
              <button type="submit" className="btn-primary" aria-label="新增她的記憶">
                <Plus size={15} />
              </button>
            </form>
          </>
        )}

        {/* Category filter chips */}
        {scopedMemories.length > 0 && (
          <div className="mem-cat-filter">
            <button
              type="button"
              className={`mem-cat-chip ${catFilter === 'all' ? 'active' : ''}`}
              onClick={() => setCatFilter('all')}
            >
              全部 ({scopedMemories.length})
            </button>
            {ALL_CATEGORIES.map((cat) => {
              const cnt = scopedMemories.filter(
                (m) => (m.category ?? inferMemoryCategory(m.text)) === cat
              ).length
              if (cnt === 0) return null
              return (
                <button
                  key={cat}
                  type="button"
                  className={`mem-cat-chip ${catFilter === cat ? 'active' : ''}`}
                  onClick={() => setCatFilter(cat)}
                >
                  {MEMORY_CATEGORY_META[cat].emoji} {MEMORY_CATEGORY_META[cat].label} ({cnt})
                </button>
              )
            })}
          </div>
        )}

        {filteredMemories.length === 0 ? (
          <p className="field-hint" style={{ marginTop: 8 }}>
            {scopedMemories.length === 0
              ? activeSubject === 'owner'
                ? '目前還是空白的，多跟她聊聊生活或喜好，她會悄悄記在這裡。'
                : developerMode
                  ? '目前她還沒記下關於自己的小事，聊幾句或點「從對話重建她的記憶」就能把她說過的話算回來。'
                  : '目前她還沒記下關於自己的小事，聊幾句或點「整理小本本」就會把她說過的話收起來。'
              : '這個分類下還沒有記憶喔。'}
          </p>
        ) : (
          <div className="memory-list" style={{ marginTop: 8 }}>
            {filteredMemories.map((m) => {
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
                  key={m.id}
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
                      {developerMode && hasVec && (
                        <span className="mem-vec-tag" title="已建立語義向量">
                          🧠
                        </span>
                      )}
                      {developerMode && reinforceCount >= 2 && (
                        <span className="mem-vec-tag" title={`重複強化 ${reinforceCount} 次，已固化穩定記憶`}>
                          ×{reinforceCount}
                        </span>
                      )}
                      {developerMode && linkCount > 0 && (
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
            })}
          </div>
        )}
      </div>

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
    </>
  )
}
