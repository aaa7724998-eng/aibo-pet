import { Send, Sparkles, Trash2 } from 'lucide-react'
import type { DiaryEntry, PetProfile } from '../../types/pet'
import { formatDiaryDate } from './helpers'

export interface DiaryTabProps {
  pet: PetProfile
  diary: DiaryEntry[]
  autoDiaryEnabled: boolean
  isWritingDiary: boolean
  replyDrafts: Record<string, string>
  setReplyDrafts: React.Dispatch<React.SetStateAction<Record<string, string>>>
  editingReplyId: string | null
  setEditingReplyId: (id: string | null) => void
  onWriteDiary: () => void
  onDeleteDiary: (id: string) => void
  onReplyDiary: (id: string, reply: string) => void
}

export function DiaryTab({
  pet,
  diary,
  autoDiaryEnabled,
  isWritingDiary,
  replyDrafts,
  setReplyDrafts,
  editingReplyId,
  setEditingReplyId,
  onWriteDiary,
  onDeleteDiary,
  onReplyDiary,
}: DiaryTabProps) {
  const handleSubmitReply = (entryId: string, e: React.FormEvent) => {
    e.preventDefault()
    const text = (replyDrafts[entryId] ?? '').trim()
    if (!text) return
    onReplyDiary(entryId, text)
    setEditingReplyId(null)
  }

  return (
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
  )
}
