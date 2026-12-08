import { FileText, Copy, Heart, Link2, Pin, Plus, Sparkles, Star, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { countMemoryGraphLinks } from '../../services/associativeMemory'
import { BOND_STAGES, getBondStage } from '../../services/bondStages'
import {
  buildMemoriesMarkdown,
  inferMemoryCategory,
  MEMORY_CATEGORY_META,
} from '../../services/memoryObserver'
import { partitionMemoriesBySubject } from '../../services/memoryPerspective'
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
  pendingStageSwitch: (typeof BOND_STAGES)[number] | null
  setPendingStageSwitch: (v: (typeof BOND_STAGES)[number] | null) => void
  onUpdateOwnerName: (name: string) => void
  onUpdatePetName: (name: string) => void
  onSetBond: (bond: number) => void
  onAddMemory: (text: string, category?: MemoryCategory) => void
  onDeleteMemory: (id: string) => void
  onToggleMemoryTier: (id: string) => void
  onBackfillVectors: () => void
  onConsolidateMemories?: () => void
  onRebuildMathMemories?: () => void
  onTriggerProactiveChat?: () => void
  onExportMarkdown: (filename: string, content: string) => void
  onCopyText: (text: string, successLabel: string) => void
  onToggleLikeTurn: (turnId: string) => void
}

export function MemoryTab({
  appState,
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
  pendingStageSwitch,
  setPendingStageSwitch,
  onUpdateOwnerName,
  onUpdatePetName,
  onSetBond,
  onAddMemory,
  onDeleteMemory,
  onToggleMemoryTier,
  onBackfillVectors,
  onConsolidateMemories,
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

  const filteredMemories = useMemo(() => {
    if (catFilter === 'all') return scopedMemories
    return scopedMemories.filter((m) => (m.category ?? inferMemoryCategory(m.text)) === catFilter)
  }, [catFilter, scopedMemories])

  const currentStage = getBondStage(pet.bond)
  const coreCount = ownerMemories.filter((m) => m.tier === 'core' || m.source === 'manual').length
  const vectorizedCount = ownerMemories.filter(
    (m) => Array.isArray(m.embedding) && m.embedding.length > 0
  ).length
  const missingVectorCount = Math.max(0, ownerMemories.length - vectorizedCount)
  const totalLinkCount = useMemo(() => countMemoryGraphLinks(ownerMemories), [ownerMemories])

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean, newCategory)
    setNewNote('')
  }

  return (
    <>
      {appState && (
        <ResonanceCard
          appState={appState}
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
        <div className="field-label">
          熟悉度階段（目前 Lv.{currentStage.level}・熟度 {Math.round(pet.bond)}）
        </div>
        <div className="field-hint">
          互動越多會慢慢從害羞變熟；若想提前體驗其他階段的語氣與地圖，點選其他階段後再確認切換。
        </div>
        <div className="stage-roadmap" style={{ marginTop: 6 }}>
          {BOND_STAGES.map((s) => {
            const active = s.id === currentStage.id
            const unlocked = pet.bond >= s.minBond
            return (
              <button
                key={s.id}
                type="button"
                className={`stage-item ${active ? 'active' : ''} ${unlocked ? '' : 'locked'}`}
                onClick={() => {
                  if (active) {
                    setPendingStageSwitch(null)
                    return
                  }
                  setPendingStageSwitch(s)
                }}
                style={{ textAlign: 'left', cursor: active ? 'default' : 'pointer' }}
                title={active ? '目前已在此階段' : '點一下預覽切換到此熟悉度階段'}
              >
                <div className="stage-item-head">
                  <span>
                    Lv.{s.level} {s.title}
                  </span>
                  <span>{active ? '目前階段' : `熟度 ${s.minBond}+`}</span>
                </div>
                <div className="stage-item-sub">{s.subtitle}</div>
              </button>
            )
          })}
        </div>
        {pendingStageSwitch && (
          <div
            className="field-hint"
            style={{
              marginTop: 8,
              padding: '8px 10px',
              borderRadius: 12,
              background: 'var(--bg-soft)',
              border: '1px solid var(--border)',
            }}
          >
            <div style={{ marginBottom: 6 }}>
              確定要切換到「Lv.{pendingStageSwitch.level} {pendingStageSwitch.title}」體驗嗎？
              目前熟度（{Math.round(pet.bond)}）會被改為 {pendingStageSwitch.minBond + 2}。
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn-primary"
                style={{ padding: '5px 12px', fontSize: 12 }}
                onClick={() => {
                  onSetBond(pendingStageSwitch.minBond + 2)
                  setPendingStageSwitch(null)
                }}
              >
                確定切換
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ padding: '5px 12px', fontSize: 12 }}
                onClick={() => setPendingStageSwitch(null)}
              >
                取消
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="field-group">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
          <div className="field-label">
            <Heart size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
            海馬迴記憶庫（{memories.length}）
          </div>
          <span className="field-hint">
            核心 {coreCount} · 向量 {vectorizedCount}/{ownerMemories.length} · 🔗 {totalLinkCount} 條連結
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

            {/* Utility bar: Vector backfill + Graph consolidation + Markdown/Copy export */}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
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
                  onClick={onRebuildMathMemories}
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
          <div
            className="field-hint"
            style={{
              marginTop: 8,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'var(--bg-soft)',
              border: '1px dashed var(--border)',
              lineHeight: 1.55,
            }}
          >
            <div style={{ fontWeight: 700, color: 'var(--ink)', marginBottom: 4 }}>
              🐱 {pet.name} 說過的話（主詞區塊預留・未來啟用自動記錄）
            </div>
            這個區塊專門用來記錄 {pet.name} 自己說過的喜好、心情與對你的承諾，與「我的記憶」完全分開、互不搞混主詞。
            目前先專注打磨「我的記憶」區塊，之後就會開啟她的自動記憶引擎。
          </div>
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
          activeSubject === 'owner' ? (
            <p className="field-hint" style={{ marginTop: 8 }}>
              {ownerMemories.length === 0
                ? '目前還是空白的，多跟她聊聊生活或喜好，她會悄悄記在這裡。'
                : '這個分類下還沒有記憶喔。'}
            </p>
          ) : null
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
                        {isCore ? '📌 核心' : '🗄️ 海馬迴'}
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
                      title={isCore ? '移至海馬迴封存' : '釘選為核心記憶'}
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
