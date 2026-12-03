import { SendHorizontal } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getBondStage } from '../services/bondStages'
import type { ChatTurn, PetProfile } from '../types/pet'
import { formatShortTime } from '../utils/id'

interface ChatRoomProps {
  pet: PetProfile
  turns: ChatTurn[]
  isReplying: boolean
  hasApiKey: boolean
  onSend: (text: string) => void
  onOpenSettings: () => void
}

export function ChatRoom({
  pet,
  turns,
  isReplying,
  hasApiKey,
  onSend,
  onOpenSettings,
}: ChatRoomProps) {
  const [input, setInput] = useState('')
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  const stage = getBondStage(pet.bond)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [turns, isReplying])

  const submit = () => {
    const clean = input.trim()
    if (!clean || isReplying) return
    onSend(clean)
    setInput('')
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  return (
    <section className="chat-card" aria-label="聊天室">
      {!hasApiKey && (
        <div className="demo-banner">
          <span>目前是本地體驗模式，貼上免費 Gemini API Key 就能跟她自然聊起來</span>
          <button type="button" className="demo-banner-link" onClick={onOpenSettings}>
            填入 Key
          </button>
        </div>
      )}

      <div ref={scrollRef} className="chat-scroll">
        {turns.length === 0 ? (
          <div className="chat-empty">
            <h2 className="chat-empty-title">{pet.name} 剛窩進這個小角落</h2>
            <p className="chat-empty-desc">
              {stage.level === 1
                ? '她現在還不太認識你，有點好奇又有點怕生。隨口打聲招呼，慢慢聊熟就好。'
                : `她現在處於「${stage.title}」階段，隨口說句什麼她就會探出頭來。`}
            </p>
            <div className="starter-row">
              {stage.starterPrompts.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="starter-chip"
                  onClick={() => onSend(text)}
                  disabled={isReplying}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => (
            <div key={turn.id} className={`turn-group ${turn.role}`}>
              {turn.actionNote && <span className="turn-action-note">{turn.actionNote}</span>}

              {turn.bubbles.map((bubble, idx) => (
                <div
                  key={`${turn.id}_${idx}`}
                  className={`msg-bubble ${turn.isError ? 'error' : ''}`}
                >
                  {bubble}
                </div>
              ))}

              {turn.isPending && (
                <div className="typing-bubble" aria-label={`${pet.name} 正在輸入`}>
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                  <span className="typing-dot" />
                </div>
              )}

              {!turn.isPending && <span className="turn-time">{formatShortTime(turn.createdAt)}</span>}
            </div>
          ))
        )}
      </div>

      <div className="chat-composer">
        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          value={input}
          placeholder={`跟 ${pet.name} 說句話…`}
          onChange={(e) => {
            setInput(e.target.value)
            e.target.style.height = 'auto'
            e.target.style.height = `${Math.min(110, e.target.scrollHeight)}px`
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <button
          type="button"
          className="send-btn"
          onClick={submit}
          disabled={isReplying || input.trim().length === 0}
          aria-label="傳送訊息"
        >
          <SendHorizontal size={18} />
        </button>
      </div>
    </section>
  )
}
