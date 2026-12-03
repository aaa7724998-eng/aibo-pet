import { BookOpen, Heart, Plus, Sparkles, Star, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { BOND_STAGES, getBondStage } from '../services/bondStages'
import type { ChatTurn, DiaryEntry, MemoryNote, PetProfile } from '../types/pet'

interface NotebookDrawerProps {
  open: boolean
  pet: PetProfile
  memories: MemoryNote[]
  diary: DiaryEntry[]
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
}

function formatDiaryDate(ts: number): string {
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(
    d.getMinutes()
  ).padStart(2, '0')}`
}

export function NotebookDrawer({
  open,
  pet,
  memories,
  diary,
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
}: NotebookDrawerProps) {
  const [tab, setTab] = useState<'memory' | 'diary'>('memory')
  const [newNote, setNewNote] = useState('')
  if (!open) return null

  const currentStage = getBondStage(pet.bond)

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean)
    setNewNote('')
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
            onClick={() => setTab('memory')}
          >
            <Heart size={14} /> 熟悉度與記憶
          </button>
          <button
            type="button"
            className={`care-tab-btn ${tab === 'diary' ? 'active' : ''}`}
            onClick={() => setTab('diary')}
          >
            <BookOpen size={14} /> 她的小手帳 ({diary.length})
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
                <span className="field-label">慢慢變熟的四個階段</span>
                <div className="stage-timeline">
                  {BOND_STAGES.map((stage) => {
                    const isCurrent = stage.id === currentStage.id
                    const isLocked = pet.bond < stage.minBond
                    return (
                      <div
                        key={stage.id}
                        className={`stage-step ${isCurrent ? 'current' : ''} ${isLocked ? 'locked' : ''}`}
                      >
                        <div>
                          <div style={{ fontWeight: 600 }}>
                            Lv.{stage.level} {stage.title}
                          </div>
                          <div className="field-hint">{stage.subtitle}</div>
                        </div>
                        <button
                          type="button"
                          className="btn-secondary"
                          style={{ padding: '4px 9px', fontSize: 11.5 }}
                          onClick={() => onSetBond(stage.minBond)}
                        >
                          {isCurrent ? '目前' : '切換體驗'}
                        </button>
                      </div>
                    )
                  })}
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">她記得關於你的事（{memories.length}）</span>
                <form onSubmit={handleAdd} style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="text-input"
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder="手動記一條，例如：喜歡喝無糖拿鐵"
                  />
                  <button
                    type="submit"
                    className="btn-primary"
                    style={{ padding: '0 12px' }}
                    aria-label="新增記憶"
                  >
                    <Plus size={16} />
                  </button>
                </form>

                {memories.length === 0 ? (
                  <p className="field-hint" style={{ margin: '6px 0 0' }}>
                    目前還是空的。多跟她隨口聊聊你的近況或喜好，她會在背景悄悄記下來。
                  </p>
                ) : (
                  <div className="memory-list">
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
                <span className="field-label">
                  你偏愛的自然語氣（{likedTurns.length}）
                </span>
                <span className="field-hint">
                  在聊天泡泡旁點亮 ☆ 收藏你覺得最自然的回覆，她會悄悄吸收最近 2 句的手感（不增加 Prompt 長度）。
                </span>
                {likedTurns.length > 0 && (
                  <div className="memory-list" style={{ marginTop: 4 }}>
                    {likedTurns.slice(-5).reverse().map((t) => (
                      <div key={t.id} className="memory-item">
                        <span style={{ display: 'inline-flex', alignItems: 'flex-start', gap: 6 }}>
                          <Star size={13} style={{ color: 'var(--accent)', marginTop: 3, flexShrink: 0 }} fill="currentColor" />
                          <span>{t.bubbles.join(' / ')}</span>
                        </span>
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
                  偶爾翻翻她今天在螢幕裡的小心情（完全獨立於聊天，不影響對話自然度）。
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
                  還沒寫過手帳喔，點上面按鈕讓她寫下第一篇吧。
                </p>
              ) : (
                <div className="memory-list">
                  {diary.map((entry) => (
                    <article key={entry.id} className="diary-card">
                      <div className="diary-card-head">
                        <span>
                          {entry.moodEmoji} {entry.stageTitle}
                        </span>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <span className="field-hint">{formatDiaryDate(entry.createdAt)}</span>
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
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
