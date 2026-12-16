import { Star, Volume2, VolumeX, Wrench } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { hapticLight } from '../../services/nativeBridge'
import type { ChatTurn, PetProfile } from '../../types/pet'
import { formatShortTime } from '../../utils/id'
import { WhisperChipRow } from './WhisperChipRow'

interface ChatTurnListProps {
  pet: PetProfile
  stageLevel: number
  stageTitle: string
  starterPrompts: string[]
  turns: ChatTurn[]
  isFiltering: boolean
  isReplying: boolean
  isSearching: boolean
  ttsEnabled: boolean
  developerMode: boolean
  speakingTurnId: string | null
  onSendStarter: (text: string) => void
  onSpeakTurn: (turnId: string, text: string) => void
  onStopSpeech: () => void
  onToggleLikeTurn: (turnId: string) => void
  onToggleFixTurn?: (turnId: string) => void
  onUndoToolChip?: (turnId: string, chipId: string) => void
  onShowToast?: (message: string) => void
  onPreviewPhoto: (url: string) => void
  onMediaLoaded: () => void
}

function getBubbleGroupClass(idx: number, total: number): string {
  if (total <= 1) return 'bubble-single'
  if (idx === 0) return 'bubble-first'
  if (idx === total - 1) return 'bubble-last'
  return 'bubble-mid'
}

function formatDividerLabel(ts: number): string {
  const d = new Date(ts)
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  if (sameDay) return `今天 ${timeStr}`
  return `${d.getMonth() + 1}/${d.getDate()} ${timeStr}`
}

export const ChatTurnList = memo(function ChatTurnList({
  pet,
  stageLevel,
  stageTitle,
  starterPrompts,
  turns,
  isFiltering,
  isReplying,
  isSearching,
  ttsEnabled,
  developerMode,
  speakingTurnId,
  onSendStarter,
  onSpeakTurn,
  onStopSpeech,
  onToggleLikeTurn,
  onToggleFixTurn,
  onUndoToolChip,
  onShowToast,
  onPreviewPhoto,
  onMediaLoaded,
}: ChatTurnListProps) {
  const [starPopTurnId, setStarPopTurnId] = useState<string | null>(null)
  const lastTapRef = useRef<{ turnId: string; at: number } | null>(null)
  const lastDoubleLikeAtRef = useRef(0)
  const popTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current)
    }
  }, [])

  const triggerDoubleLike = (turn: ChatTurn) => {
    if (turn.role !== 'assistant' || turn.isError || turn.isPending) return
    if (!turn.bubbles.some((b) => b.trim().length > 0)) return
    const now = Date.now()
    if (now - lastDoubleLikeAtRef.current < 350) return
    lastDoubleLikeAtRef.current = now

    void hapticLight()
    onToggleLikeTurn(turn.id)
    if (!turn.liked) {
      setStarPopTurnId(turn.id)
      if (popTimerRef.current !== null) window.clearTimeout(popTimerRef.current)
      popTimerRef.current = window.setTimeout(() => {
        setStarPopTurnId((cur) => (cur === turn.id ? null : cur))
      }, 650)
    }
  }

  if (turns.length === 0) {
    if (isFiltering) {
      return (
        <div className="chat-empty">
          <h2 className="chat-empty-title">找不到符合條件的對話</h2>
          <p className="chat-empty-desc">換個關鍵字或清除篩選條件看看喔。</p>
        </div>
      )
    }
    return (
      <div className="chat-empty">
        <h2 className="chat-empty-title">{pet.name} 剛窩進這個小角落</h2>
        <p className="chat-empty-desc">
          {stageLevel === 1
            ? '她現在還不太認識你，有點好奇又有點怕生。隨口打聲招呼、或拍張照給她看，慢慢聊熟就好。'
            : `她現在處於「${stageTitle}」階段，隨口說句什麼她就會探出頭來。`}
        </p>
        <div className="starter-row">
          {starterPrompts.map((text) => (
            <button
              key={text}
              type="button"
              className="starter-chip"
              onClick={() => onSendStarter(text)}
              disabled={isReplying}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    )
  }

  return (
    <>
      {turns.map((turn, turnIdx) => {
        const prevTurn = turnIdx > 0 ? turns[turnIdx - 1] : null
        const showTimeDivider =
          prevTurn !== null && turn.createdAt - prevTurn.createdAt > 45 * 60_000
        const spokenFull = turn.bubbles.join('，')
        const isThisSpeaking = speakingTurnId === turn.id
        const isLikeable =
          turn.role === 'assistant' && !turn.isError && !turn.isPending && spokenFull.trim().length > 0
        return (
          <div key={turn.id} className="turn-block">
            {showTimeDivider && (
              <div className="chat-time-divider" role="separator">
                <span>{formatDividerLabel(turn.createdAt)}</span>
              </div>
            )}
            <div className={`turn-group ${turn.role}`}>
              {turn.isProactive && !turn.isPending && (
                <span className="proactive-tag">✨ 突然想到你</span>
              )}
              {turn.actionNote && <span className="turn-action-note">{turn.actionNote}</span>}

              {turn.images && turn.images.length > 0 && (
                <div className="turn-images">
                  {turn.images.map((img) => (
                    <button
                      key={img.id}
                      type="button"
                      className="turn-photo-btn"
                      onClick={() => onPreviewPhoto(img.previewUrl)}
                      aria-label="放大檢視照片"
                    >
                      <img
                        src={img.previewUrl}
                        alt="分享的照片"
                        className="turn-photo"
                        onLoad={onMediaLoaded}
                        loading="lazy"
                        decoding="async"
                      />
                    </button>
                  ))}
                </div>
              )}

              {turn.bubbles.map((bubble, idx) => (
                <div
                  key={`${turn.id}_${idx}`}
                  className={`msg-bubble ${getBubbleGroupClass(idx, turn.bubbles.length)} ${
                    turn.isError ? 'error' : ''
                  } ${turn.isPending && idx === turn.bubbles.length - 1 ? 'streaming' : ''} ${
                    isLikeable ? 'likeable' : ''
                  }`}
                  onDoubleClick={isLikeable ? () => triggerDoubleLike(turn) : undefined}
                  onTouchEnd={
                    isLikeable
                      ? () => {
                          const now = Date.now()
                          const prev = lastTapRef.current
                          if (prev && prev.turnId === turn.id && now - prev.at <= 320) {
                            lastTapRef.current = null
                            triggerDoubleLike(turn)
                          } else {
                            lastTapRef.current = { turnId: turn.id, at: now }
                          }
                        }
                      : undefined
                  }
                >
                  {bubble}
                </div>
              ))}

              {starPopTurnId === turn.id && (
                <span className="star-pop-badge" aria-hidden="true">
                  ★
                </span>
              )}

              {turn.isPending && (turn.bubbles.length === 0 || isSearching) && (
                <div className="typing-bubble" aria-label={`${pet.name} 正在輸入`}>
                  {isSearching ? (
                    <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>悄悄查一下…</span>
                  ) : (
                    <>
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                    </>
                  )}
                </div>
              )}

              {!turn.isPending && turn.toolChips && turn.toolChips.length > 0 && (
                <WhisperChipRow
                  turnId={turn.id}
                  chips={turn.toolChips}
                  onUndoToolChip={onUndoToolChip}
                  onShowToast={onShowToast}
                />
              )}

              {!turn.isPending && (
                <div className="turn-meta-row">
                  <span className="turn-time">{formatShortTime(turn.createdAt)}</span>
                  {turn.role === 'assistant' && !turn.isError && ttsEnabled && spokenFull.trim() && (
                    <button
                      type="button"
                      className={`quiet-tts-btn ${isThisSpeaking ? 'speaking' : ''}`}
                      onClick={() =>
                        isThisSpeaking ? onStopSpeech() : onSpeakTurn(turn.id, spokenFull)
                      }
                      aria-label={isThisSpeaking ? '停止唸出' : '聽她唸這句'}
                      title={isThisSpeaking ? '停止唸出' : '聽她唸這句'}
                    >
                      {isThisSpeaking ? <VolumeX size={12} /> : <Volume2 size={12} />}
                    </button>
                  )}
                  {turn.role === 'assistant' && !turn.isError && spokenFull.trim() && (
                    <button
                      type="button"
                      className={`quiet-tts-btn ${turn.liked ? 'speaking starred' : ''}`}
                      onClick={() => {
                        void hapticLight()
                        onToggleLikeTurn(turn.id)
                      }}
                      aria-label={turn.liked ? '取消收藏語氣' : '收藏這句自然語氣'}
                      title={turn.liked ? '已收藏這句自然語氣' : '喜歡這句的語氣（她會悄悄學起來）'}
                    >
                      <Star size={12} fill={turn.liked ? 'currentColor' : 'none'} />
                    </button>
                  )}
                  {developerMode &&
                    turn.role === 'assistant' &&
                    !turn.isError &&
                    spokenFull.trim() &&
                    onToggleFixTurn && (
                      <button
                        type="button"
                        className={`quiet-tts-btn ${turn.needsFix ? 'speaking' : ''}`}
                        onClick={() => {
                          void hapticLight()
                          onToggleFixTurn(turn.id)
                        }}
                        aria-label={turn.needsFix ? '取消待精修標記' : '標記這句待精修'}
                        title={turn.needsFix ? '已標記待精修（僅用於匯出微調資料）' : '這句不太自然？標記待精修（僅用於匯出微調資料）'}
                      >
                        <Wrench size={12} />
                      </button>
                    )}
                </div>
              )}
            </div>
          </div>
        )
      })}
    </>
  )
})
