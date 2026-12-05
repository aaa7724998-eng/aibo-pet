import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  Heart,
  Image as ImageIcon,
  Pin,
  Plus,
  Send,
  Settings,
  Sparkles,
  Star,
  Trash2,
} from 'lucide-react'
import { memo, startTransition, useMemo, useState } from 'react'
import { BOND_STAGES, getBondStage } from '../services/bondStages'
import {
  buildMemoriesMarkdown,
  inferMemoryCategory,
  MEMORY_CATEGORY_META,
} from '../services/memoryObserver'
import { OUTING_SPOTS } from '../services/outingService'
import type {
  ChatTurn,
  DiaryEntry,
  MemoryCategory,
  MemoryNote,
  PetProfile,
  PostcardItem,
  SouvenirItem,
  WishItem,
} from '../types/pet'

export type NotebookTab = 'memory' | 'diary' | 'album' | 'wishlist'

interface NotebookDrawerProps {
  open: boolean
  activeTab: NotebookTab
  onChangeTab: (tab: NotebookTab) => void
  hasApiKey: boolean
  onOpenSettings: () => void
  pet: PetProfile
  memories: MemoryNote[]
  diary: DiaryEntry[]
  unreadDiaryCount: number
  autoDiaryEnabled: boolean
  postcards: PostcardItem[]
  souvenirs: SouvenirItem[]
  unreadPostcardCount: number
  wishlist: WishItem[]
  likedTurns: ChatTurn[]
  isWritingDiary: boolean
  isBackfillingVectors: boolean
  canUseVectorEmbed: boolean
  onClose: () => void
  onUpdateOwnerName: (name: string) => void
  onUpdatePetName: (name: string) => void
  onSetBond: (bond: number) => void
  onAddMemory: (text: string, category?: MemoryCategory) => void
  onDeleteMemory: (id: string) => void
  onToggleMemoryTier: (id: string) => void
  onBackfillVectors: () => void
  onExportMarkdown: (filename: string, content: string) => void
  onCopyText: (text: string, successLabel: string) => void
  onAddWish: (text: string, owner: 'aibo' | 'user') => void
  onToggleWishDone: (id: string) => void
  onDeleteWish: (id: string) => void
  onToggleLikeTurn: (turnId: string) => void
  onWriteDiary: () => void
  onDeleteDiary: (id: string) => void
  onReplyDiary: (id: string, reply: string) => void
  onMarkDiariesRead: () => void
  onMarkPostcardsRead: () => void
  onSavePostcard: (card: PostcardItem) => void
  onDeletePostcard: (id: string) => void
  onOpenOuting: () => void
}

const ALL_CATEGORIES: MemoryCategory[] = [
  'identity',
  'preference',
  'habit',
  'goal',
  'event',
  'dislike',
]

function formatDiaryDate(entry: DiaryEntry): string {
  if (entry.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(entry.dateKey)) {
    const [, m, d] = entry.dateKey.split('-')
    return `${Number(m)}/${Number(d)}`
  }
  const d = new Date(entry.createdAt)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`
}

export const NotebookDrawer = memo(function NotebookDrawer({
  open,
  activeTab: tab,
  onChangeTab: setTab,
  hasApiKey,
  onOpenSettings,
  pet,
  memories,
  diary,
  unreadDiaryCount,
  autoDiaryEnabled,
  postcards,
  souvenirs,
  unreadPostcardCount,
  wishlist,
  likedTurns,
  isWritingDiary,
  isBackfillingVectors,
  canUseVectorEmbed,
  onClose,
  onUpdateOwnerName,
  onUpdatePetName,
  onSetBond,
  onAddMemory,
  onDeleteMemory,
  onToggleMemoryTier,
  onBackfillVectors,
  onExportMarkdown,
  onCopyText,
  onAddWish,
  onToggleWishDone,
  onDeleteWish,
  onToggleLikeTurn,
  onWriteDiary,
  onDeleteDiary,
  onReplyDiary,
  onMarkDiariesRead,
  onMarkPostcardsRead,
  onSavePostcard,
  onDeletePostcard,
  onOpenOuting,
}: NotebookDrawerProps) {
  const [newNote, setNewNote] = useState('')
  const [newCategory, setNewCategory] = useState<MemoryCategory>('preference')
  const [catFilter, setCatFilter] = useState<MemoryCategory | 'all'>('all')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null)
  const [lightboxCard, setLightboxCard] = useState<PostcardItem | null>(null)
  const [pendingStageSwitch, setPendingStageSwitch] = useState<(typeof BOND_STAGES)[number] | null>(
    null
  )
  const [wishText, setWishText] = useState('')
  const [wishOwner, setWishOwner] = useState<'aibo' | 'user'>('aibo')

  const filteredMemories = useMemo(() => {
    if (catFilter === 'all') return memories
    return memories.filter((m) => (m.category ?? inferMemoryCategory(m.text)) === catFilter)
  }, [catFilter, memories])

  if (!open) return null

  const currentStage = getBondStage(pet.bond)
  const coreCount = memories.filter((m) => m.tier === 'core' || m.source === 'manual').length
  const vectorizedCount = memories.filter((m) => Array.isArray(m.embedding) && m.embedding.length > 0).length
  const missingVectorCount = Math.max(0, memories.length - vectorizedCount)
  const doneWishCount = wishlist.filter((w) => w.done).length

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean, newCategory)
    setNewNote('')
  }

  const handleAddWishSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = wishText.trim()
    if (!clean) return
    onAddWish(clean, wishOwner)
    setWishText('')
  }

  const handleSwitchTab = (next: NotebookTab) => {
    startTransition(() => setTab(next))
    if (next === 'diary' && unreadDiaryCount > 0) {
      window.setTimeout(onMarkDiariesRead, 350)
    }
    if (next === 'album' && unreadPostcardCount > 0) {
      window.setTimeout(onMarkPostcardsRead, 350)
    }
  }

  const handleSubmitReply = (entryId: string, e: React.FormEvent) => {
    e.preventDefault()
    const text = (replyDrafts[entryId] ?? '').trim()
    if (!text) return
    onReplyDiary(entryId, text)
    setEditingReplyId(null)
  }

  return (
    <section className="editorial-page-view journal-page-view" aria-label="小本本、小手帳、明信片與願望瓶">
      <div className="editorial-page-inner">
        <header className="editorial-header">
          <div>
            <div className="editorial-eyebrow">
              Lv.{currentStage.level} {currentStage.title} · {diary.length} 篇手帳 · {postcards.length} 張明信片
            </div>
            <h1 className="editorial-title">{pet.name} 的小本本</h1>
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

        <div className="care-tabs editorial-pill-tabs journal-four-tabs" role="tablist" aria-label="收藏分頁">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'diary'}
            className={`care-tab-btn ${tab === 'diary' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('diary')}
          >
            <BookOpen size={13} /> 小手帳
            {unreadDiaryCount > 0 && <span className="inline-unread-dot" aria-label="有未讀手帳" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'album'}
            className={`care-tab-btn ${tab === 'album' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('album')}
          >
            <ImageIcon size={13} /> 明信片
            {unreadPostcardCount > 0 && <span className="inline-unread-dot" aria-label="有新明信片" />}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'memory'}
            className={`care-tab-btn ${tab === 'memory' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('memory')}
          >
            <Heart size={13} /> 海馬迴
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'wishlist'}
            className={`care-tab-btn ${tab === 'wishlist' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('wishlist')}
          >
            <Sparkles size={13} /> 願望瓶
          </button>
        </div>

        <div className="editorial-body">
          <div key={tab} className="tab-pane-enter">
          {tab === 'memory' && (
            <>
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
                    核心 {coreCount} · 向量 {vectorizedCount}/{memories.length}
                  </span>
                </div>
                <div className="field-hint">
                  每次對話固定只取前 6 條核心＋最相關 3 條海馬迴記憶，點 📌 可切換是否釘選為核心。
                </div>

                {/* Utility bar: Vector backfill + Markdown/Copy export */}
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

                {/* Add memory with category */}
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
                    placeholder="手動記一條，例如：喜歡喝無糖拿鐵"
                    maxLength={80}
                  />
                  <button type="submit" className="btn-primary" aria-label="新增記憶">
                    <Plus size={15} />
                  </button>
                </form>

                {/* Category filter chips */}
                {memories.length > 0 && (
                  <div className="mem-cat-filter">
                    <button
                      type="button"
                      className={`mem-cat-chip ${catFilter === 'all' ? 'active' : ''}`}
                      onClick={() => setCatFilter('all')}
                    >
                      全部 ({memories.length})
                    </button>
                    {ALL_CATEGORIES.map((cat) => {
                      const cnt = memories.filter(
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
                    {memories.length === 0
                      ? '目前還是空白的，多跟她聊聊生活或喜好，她會悄悄記在這裡。'
                      : '這個分類下還沒有記憶喔。'}
                  </p>
                ) : (
                  <div className="memory-list" style={{ marginTop: 8 }}>
                    {filteredMemories.map((m) => {
                      const cat = m.category ?? inferMemoryCategory(m.text)
                      const meta = MEMORY_CATEGORY_META[cat]
                      const isCore = m.tier === 'core' || (m.tier === undefined && m.source === 'manual')
                      const hasVec = Array.isArray(m.embedding) && m.embedding.length > 0
                      return (
                        <div key={m.id} className="memory-item">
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
                            </div>
                            <div style={{ marginTop: 3, lineHeight: 1.45 }}>{m.text}</div>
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
          )}

          {tab === 'diary' && (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  📓 {pet.name} 的角落小手帳
                </div>
                <div className="field-hint">
                  {autoDiaryEnabled
                    ? '已開啟自動習慣：她會在睡前或隔天悄悄記下今天的天氣、聊天、睡眠、外出與互動（不影響主對話自然度）。'
                    : '目前為手動模式；可至設定開啟「每天自動寫角落小手帳」。'}
                </div>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ marginTop: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  onClick={onWriteDiary}
                  disabled={isWritingDiary}
                >
                  <Sparkles size={14} />
                  {isWritingDiary ? '正在偷寫今天這一頁…' : '翻開今天的新一頁'}
                </button>
              </div>

              {diary.length === 0 ? (
                <p className="field-hint" style={{ textAlign: 'center' }}>
                  還沒寫過手帳喔，點上面按鈕或今晚陪睡後讓她悄悄寫下第一篇吧。
                </p>
              ) : (
                <div className="memory-list">
                  {diary.map((entry) => {
                    const isEditing = editingReplyId === entry.id
                    return (
                      <article key={entry.id} className="diary-card">
                        <div className="diary-card-head">
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span>
                              {entry.moodEmoji} {entry.stageTitle}
                            </span>
                            {entry.origin === 'auto' && (
                              <span className="diary-origin-badge">悄悄寫下</span>
                            )}
                          </span>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            <span className="field-hint">{formatDiaryDate(entry)}</span>
                            <button
                              type="button"
                              className="memory-del-btn"
                              onClick={() => onDeleteDiary(entry.id)}
                              aria-label="刪除這篇手帳"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <p className="diary-card-body">{entry.content}</p>

                        {entry.topics && entry.topics.length > 0 && (
                          <div className="diary-topic-row">
                            {entry.topics.map((tag) => (
                              <span key={tag} className="diary-topic-chip">
                                {tag}
                              </span>
                            ))}
                          </div>
                        )}

                        {entry.userReply && !isEditing ? (
                          <div
                            className="diary-sticky-note"
                            onClick={() => {
                              setReplyDrafts((prev) => ({ ...prev, [entry.id]: entry.userReply ?? '' }))
                              setEditingReplyId(entry.id)
                            }}
                            title="點一下修改紙條"
                          >
                            <span className="diary-sticky-label">📝 你留的小紙條：</span>
                            <span>{entry.userReply}</span>
                          </div>
                        ) : isEditing ? (
                          <form
                            className="diary-reply-form"
                            onSubmit={(e) => handleSubmitReply(entry.id, e)}
                          >
                            <input
                              className="text-input diary-reply-input"
                              value={replyDrafts[entry.id] ?? ''}
                              onChange={(e) =>
                                setReplyDrafts((prev) => ({ ...prev, [entry.id]: e.target.value }))
                              }
                              placeholder="留一句小紙條給她（下篇手帳可能會提起喔）"
                              maxLength={60}
                              autoFocus
                            />
                            <button type="submit" className="btn-primary diary-reply-send" aria-label="貼上紙條">
                              <Send size={13} />
                            </button>
                          </form>
                        ) : (
                          <button
                            type="button"
                            className="diary-reply-trigger"
                            onClick={() => {
                              setReplyDrafts((prev) => ({ ...prev, [entry.id]: '' }))
                              setEditingReplyId(entry.id)
                            }}
                          >
                            ✏️ 在這頁貼張回信小紙條
                          </button>
                        )}
                      </article>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          {tab === 'album' && (
            <div className="care-section">
              <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 14.5, fontWeight: 700 }}>
                    🎁 路邊小紀念品櫃（{souvenirs.length}/{OUTING_SPOTS.length}）
                  </span>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 12, padding: '4px 10px' }}
                    onClick={() => {
                      onClose()
                      onOpenOuting()
                    }}
                  >
                    🎒 去外面看看
                  </button>
                </div>
                {souvenirs.length === 0 ? (
                  <p className="field-hint" style={{ marginTop: 8 }}>
                    還沒收集到紀念品喔！幫她裝小背包出去散步，她會從路邊撿可愛小東西帶回來。
                  </p>
                ) : (
                  <div className="souvenir-shelf">
                    {souvenirs.map((item) => (
                      <div key={item.id} className="souvenir-pill" title={`來自：${item.spotName}`}>
                        <span className="souvenir-emoji">{item.emoji}</span>
                        <span>{item.name}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="field-label" style={{ marginTop: 4 }}>
                🖼️ 拍立得與風景明信片（{postcards.length}）
              </div>
              {postcards.length === 0 ? (
                <p className="field-hint" style={{ textAlign: 'center', marginTop: 8 }}>
                  相簿還是空的；點「去外面看看」拍一張天空給她，或讓她背小背包去散步吧！
                </p>
              ) : (
                <div className="postcard-grid">
                  {postcards.map((card) => (
                    <article
                      key={card.id}
                      className="postcard-thumb"
                      onClick={() => setLightboxCard(card)}
                    >
                      {card.imageDataUrl && (
                        <img
                          src={card.imageDataUrl}
                          alt={card.placeLabel}
                          className="postcard-thumb-img"
                          loading="lazy"
                          decoding="async"
                        />
                      )}
                      <div className="postcard-thumb-meta">
                        <span className="postcard-thumb-place">
                          {card.kind === 'photo_outing' ? '📷' : '🎒'} {card.placeLabel}
                        </span>
                        <span className="postcard-thumb-cap">{card.caption}</span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'wishlist' && (
            <div className="care-section">
              <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>🌠 {pet.name} 的願望瓶</span>
                  <span className="field-hint">
                    已實現 {doneWishCount}/{wishlist.length}
                  </span>
                </div>
                <div className="field-hint" style={{ marginTop: 4 }}>
                  把她想做的可愛小事，或你想一起達成的生活心願裝進玻璃瓶裡；實現打勾後，她今晚寫小手帳時可能會悄悄提起喔！
                </div>

                <div className="seg-tabs" style={{ marginTop: 10 }}>
                  <button
                    type="button"
                    className={`seg-tab ${wishOwner === 'aibo' ? 'active' : ''}`}
                    onClick={() => setWishOwner('aibo')}
                  >
                    🐾 {pet.name} 的心願
                  </button>
                  <button
                    type="button"
                    className={`seg-tab ${wishOwner === 'user' ? 'active' : ''}`}
                    onClick={() => setWishOwner('user')}
                  >
                    🎯 我的小目標
                  </button>
                </div>

                <form className="memory-add-row" onSubmit={handleAddWishSubmit} style={{ marginTop: 8 }}>
                  <input
                    className="text-input"
                    value={wishText}
                    onChange={(e) => setWishText(e.target.value)}
                    placeholder={
                      wishOwner === 'aibo'
                        ? '例：想去看一次夜景、想聽你推薦一首歌'
                        : '例：這週連續早睡三天、週末去散步'
                    }
                    maxLength={50}
                  />
                  <button type="submit" className="btn-primary" aria-label="加入願望">
                    <Plus size={15} />
                  </button>
                </form>
              </div>

              {wishlist.length === 0 ? (
                <p className="field-hint" style={{ textAlign: 'center' }}>
                  願望瓶目前空空的，放進第一個小願望吧！
                </p>
              ) : (
                <div className="memory-list">
                  {wishlist.map((w) => (
                    <div key={w.id} className={`memory-item wish-item ${w.done ? 'done' : ''}`}>
                      <button
                        type="button"
                        className={`wish-check-btn ${w.done ? 'checked' : ''}`}
                        onClick={() => onToggleWishDone(w.id)}
                        aria-label={w.done ? '取消完成' : '標記實現'}
                      >
                        {w.done && <Check size={12} />}
                      </button>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="wish-text">{w.text}</div>
                        <div className="field-hint" style={{ fontSize: 11 }}>
                          {w.owner === 'aibo' ? `🐾 ${pet.name} 的願望` : '🎯 我的目標'}
                          {w.done ? ' · ✨ 已實現' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="memory-del-btn"
                        onClick={() => onDeleteWish(w.id)}
                        aria-label="刪除願望"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          </div>
        </div>
      </div>

      {lightboxCard && (
        <div
          className="postcard-lightbox"
          onClick={(e) => {
            e.stopPropagation()
            setLightboxCard(null)
          }}
        >
          <div className="postcard-lightbox-card" onClick={(e) => e.stopPropagation()}>
            {lightboxCard.imageDataUrl && (
              <img
                src={lightboxCard.imageDataUrl}
                alt={lightboxCard.placeLabel}
                className="postcard-lightbox-img"
              />
            )}
            {lightboxCard.souvenir && (
              <div className="postcard-souvenir-banner">
                🎁 帶回紀念品：{lightboxCard.souvenir.emoji} {lightboxCard.souvenir.name}
              </div>
            )}
            <div className="postcard-lightbox-actions">
              <button
                type="button"
                className="btn-primary"
                style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
                onClick={() => onSavePostcard(lightboxCard)}
              >
                <Download size={14} /> 儲存／分享
              </button>
              {typeof lightboxCard.destLat === 'number' && typeof lightboxCard.destLon === 'number' && (
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${lightboxCard.destLat},${lightboxCard.destLon}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary"
                  style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                >
                  🗺️ 地圖
                </a>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  onDeletePostcard(lightboxCard.id)
                  setLightboxCard(null)
                }}
                aria-label="刪除明信片"
              >
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setLightboxCard(null)}
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  )
})
