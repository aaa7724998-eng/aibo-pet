import { BookOpen, Heart, Plus, Send, Sparkles, Star, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { BOND_STAGES, getBondStage } from '../services/bondStages'
import type { ChatTurn, DiaryEntry, MemoryNote, PetProfile } from '../types/pet'

interface NotebookDrawerProps {
  open: boolean
  initialTab?: 'memory' | 'diary'
  pet: PetProfile
  memories: MemoryNote[]
  diary: DiaryEntry[]
  unreadDiaryCount: number
  autoDiaryEnabled: boolean
  likedTurns: ChatTurn[]
  isWritingDiary: boolean
  onClose: () => void
  onUpdateOwnerName: (name: string) => void
  onUpdatePetName: (name: string) => void
  onSetBond: (bond: number) => void
  onAddMemory: (text: string) => void
  onDeleteMemory: (id: string) => void
  onToggleLikeTurn: (turnId: string) => void
  onWriteDiary: () => void
  onDeleteDiary: (id: string) => void
  onReplyDiary: (id: string, reply: string) => void
  onMarkDiariesRead: () => void
}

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

export function NotebookDrawer({
  open,
  initialTab = 'memory',
  pet,
  memories,
  diary,
  unreadDiaryCount,
  autoDiaryEnabled,
  likedTurns,
  isWritingDiary,
  onClose,
  onUpdateOwnerName,
  onUpdatePetName,
  onSetBond,
  onAddMemory,
  onDeleteMemory,
  onToggleLikeTurn,
  onWriteDiary,
  onDeleteDiary,
  onReplyDiary,
  onMarkDiariesRead,
}: NotebookDrawerProps) {
  const [tab, setTab] = useState<'memory' | 'diary'>(initialTab)
  const [newNote, setNewNote] = useState('')
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({})
  const [editingReplyId, setEditingReplyId] = useState<string | null>(null)
  if (!open) return null

  const currentStage = getBondStage(pet.bond)

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean)
    setNewNote('')
  }

  const handleSwitchTab = (next: 'memory' | 'diary') => {
    setTab(next)
    if (next === 'diary' && unreadDiaryCount > 0) {
      onMarkDiariesRead()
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
    <div className="overlay-backdrop drawer-mode sheet-backdrop" onClick={onClose}>
      <aside
        className="drawer-panel bottom-sheet-panel"
        onClick={(e) => e.stopPropagation()}
        aria-label="小本本與小手帳"
      >
        <div className="modal-sheet-grip" aria-hidden="true" />
        <div className="panel-header">
          <h2 className="panel-title">小本本與小手帳</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="care-tabs" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'memory' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('memory')}
          >
            <Heart size={14} /> 熟悉度與記憶
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'diary' ? 'active' : ''}`}
            onClick={() => handleSwitchTab('diary')}
          >
            <BookOpen size={14} /> 她的小手帳 ({diary.length})
            {unreadDiaryCount > 0 && <span className="inline-unread-dot" aria-label="有未讀手帳" />}
          </button>
        </div>

        <div className="panel-body">
          {tab === 'memory' ? (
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
                  互動越多會慢慢從害羞變熟；你也可以直接點下面卡片切換體驗不同階段的語氣。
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
                        onClick={() => onSetBond(s.minBond + 2)}
                        style={{ textAlign: 'left', cursor: 'pointer' }}
                        title="點一下切換到此熟悉度階段"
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
              </div>

              <div className="field-group">
                <div className="field-label">
                  <Heart size={13} style={{ display: 'inline', verticalAlign: '-2px', marginRight: 4 }} />
                  她記得關於你的事（{memories.length}）
                </div>
                <div className="field-hint">
                  背景海馬迴會自動檢索最相關的 3 條＋核心 6 條，絕不撐爆對話 prompt。
                </div>

                <form className="memory-add-row" onSubmit={handleAdd} style={{ marginTop: 6 }}>
                  <input
                    className="text-input"
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="手動記一條，例如：最近喜歡喝無糖拿鐵"
                    maxLength={80}
                  />
                  <button type="submit" className="btn-primary" aria-label="新增記憶">
                    <Plus size={15} />
                  </button>
                </form>

                {memories.length === 0 ? (
                  <p className="field-hint" style={{ marginTop: 8 }}>
                    目前還是空白的，多跟她聊聊生活或喜好，她會悄悄記在這裡。
                  </p>
                ) : (
                  <div className="memory-list" style={{ marginTop: 8 }}>
                    {memories.map((m) => (
                      <div key={m.id} className="memory-item">
                        <span>{m.text}</span>
                        <button
                          type="button"
                          className="memory-del-btn"
                          onClick={() => onDeleteMemory(m.id)}
                          aria-label="刪除這條記憶"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    ))}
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
          ) : (
            <div className="care-section">
              <div className="pomo-clock-card">
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}>
                  📓 {pet.name} 的角落小手帳
                </div>
                <div className="field-hint">
                  {autoDiaryEnabled
                    ? '已開啟自動習慣：她會在睡前或隔天悄悄記下今天的天氣、聊天與互動（不影響主對話自然度）。'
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
        </div>
      </aside>
    </div>
  )
}
