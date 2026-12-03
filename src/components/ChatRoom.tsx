import { ImagePlus, Search, SendHorizontal, Star, Volume2, VolumeX, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { getBondStage } from '../services/bondStages'
import { hapticLight } from '../services/nativeBridge'
import type { ChatImage, ChatTurn, PetProfile } from '../types/pet'
import { formatShortTime } from '../utils/id'
import { compressImageFile } from '../utils/image'

export type SheetSnap = 'peek' | 'half' | 'full'

interface ChatRoomProps {
  pet: PetProfile
  turns: ChatTurn[]
  isReplying: boolean
  isSearching: boolean
  hasApiKey: boolean
  ttsEnabled: boolean
  speakingTurnId: string | null
  sheetSnap: SheetSnap
  onChangeSheetSnap: (snap: SheetSnap) => void
  onSend: (text: string, images: ChatImage[], forceSearch: boolean) => void
  onSpeakTurn: (turnId: string, text: string) => void
  onStopSpeech: () => void
  onToggleLikeTurn: (turnId: string) => void
  onOpenSettings: () => void
}

export function ChatRoom({
  pet,
  turns,
  isReplying,
  isSearching,
  hasApiKey,
  ttsEnabled,
  speakingTurnId,
  sheetSnap,
  onChangeSheetSnap,
  onSend,
  onSpeakTurn,
  onStopSpeech,
  onToggleLikeTurn,
  onOpenSettings,
}: ChatRoomProps) {
  const [input, setInput] = useState('')
  const [pendingImages, setPendingImages] = useState<ChatImage[]>([])
  const [searchMode, setSearchMode] = useState(false)
  const [dragDeltaY, setDragDeltaY] = useState(0)
  const dragStartRef = useRef<{ y: number; active: boolean }>({ y: 0, active: false })
  const scrollRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const stage = getBondStage(pet.bond)

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
  }, [turns, isReplying, sheetSnap])

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    for (const file of Array.from(files).slice(0, 2)) {
      const compressed = await compressImageFile(file)
      if (compressed) {
        setPendingImages((prev) => [...prev.slice(-1), compressed])
      }
    }
    if (fileRef.current) fileRef.current.value = ''
  }

  const submit = () => {
    const clean = input.trim()
    if ((!clean && pendingImages.length === 0) || isReplying) return
    void hapticLight()
    onSend(clean, pendingImages, searchMode)
    setInput('')
    setPendingImages([])
    setSearchMode(false)
    if (sheetSnap === 'peek') onChangeSheetSnap('half')
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
  }

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    dragStartRef.current = { y: e.clientY, active: true }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragStartRef.current.active) return
    const dy = e.clientY - dragStartRef.current.y
    setDragDeltaY(Math.max(-140, Math.min(140, dy)))
  }

  const handleDragEnd = () => {
    if (!dragStartRef.current.active) return
    dragStartRef.current.active = false
    const dy = dragDeltaY
    setDragDeltaY(0)

    if (Math.abs(dy) < 22) {
      // Quick tap cycles half -> full -> peek -> half
      const next: SheetSnap =
        sheetSnap === 'half' ? 'full' : sheetSnap === 'full' ? 'peek' : 'half'
      void hapticLight()
      onChangeSheetSnap(next)
      return
    }

    if (dy < -32) {
      // Swiped up
      void hapticLight()
      onChangeSheetSnap(sheetSnap === 'peek' ? 'half' : 'full')
    } else if (dy > 32) {
      // Swiped down
      void hapticLight()
      onChangeSheetSnap(sheetSnap === 'full' ? 'half' : 'peek')
    }
  }

  const lastAssistantText = [...turns]
    .reverse()
    .find((t) => t.role === 'assistant' && t.bubbles.length > 0)
    ?.bubbles.slice(-1)[0]

  return (
    <section
      className={`chat-card sheet-${sheetSnap} ${dragDeltaY !== 0 ? 'dragging' : ''}`}
      style={dragDeltaY !== 0 ? { transform: `translateY(${dragDeltaY * 0.45}px)` } : undefined}
      aria-label="聊天室"
    >
      {/* Mobile Draggable Bottom Sheet Handle */}
      <div
        className="sheet-drag-handle"
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        role="button"
        tabIndex={0}
        aria-label="上下滑動切換聊天抽屜高度"
      >
        <span className="sheet-handle-pill" />
        <span className="sheet-handle-label">
          {sheetSnap === 'peek'
            ? lastAssistantText
              ? `「${lastAssistantText.slice(0, 22)}${lastAssistantText.length > 22 ? '…' : ''}」· 上滑展開`
              : '上滑展開聊天'
            : sheetSnap === 'full'
              ? '下滑看小房間'
              : '上下滑動調整畫面'}
        </span>
      </div>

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
                ? '她現在還不太認識你，有點好奇又有點怕生。隨口打聲招呼、或拍張照給她看，慢慢聊熟就好。'
                : `她現在處於「${stage.title}」階段，隨口說句什麼她就會探出頭來。`}
            </p>
            <div className="starter-row">
              {stage.starterPrompts.map((text) => (
                <button
                  key={text}
                  type="button"
                  className="starter-chip"
                  onClick={() => onSend(text, [], false)}
                  disabled={isReplying}
                >
                  {text}
                </button>
              ))}
            </div>
          </div>
        ) : (
          turns.map((turn) => {
            const spokenFull = turn.bubbles.join('，')
            const isThisSpeaking = speakingTurnId === turn.id
            return (
              <div key={turn.id} className={`turn-group ${turn.role}`}>
                {turn.actionNote && <span className="turn-action-note">{turn.actionNote}</span>}

                {turn.images && turn.images.length > 0 && (
                  <div className="turn-images">
                    {turn.images.map((img) => (
                      <img key={img.id} src={img.previewUrl} alt="分享的照片" className="turn-photo" />
                    ))}
                  </div>
                )}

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
                        className={`quiet-tts-btn ${turn.liked ? 'speaking' : ''}`}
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
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {pendingImages.length > 0 && (
        <div className="pending-photo-strip">
          {pendingImages.map((img) => (
            <div key={img.id} className="pending-photo-item">
              <img src={img.previewUrl} alt="待傳送照片" />
              <button
                type="button"
                className="pending-photo-remove"
                onClick={() => setPendingImages((prev) => prev.filter((p) => p.id !== img.id))}
                aria-label="移除照片"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="chat-composer">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => void handlePickFiles(e.target.files)}
        />

        <button
          type="button"
          className="composer-tool-btn"
          onClick={() => fileRef.current?.click()}
          disabled={isReplying}
          title="傳照片給她看"
          aria-label="傳照片給她看"
        >
          <ImagePlus size={18} />
        </button>

        <button
          type="button"
          className={`composer-tool-btn ${searchMode ? 'active' : ''}`}
          onClick={() => {
            void hapticLight()
            setSearchMode((v) => !v)
          }}
          disabled={isReplying}
          title={searchMode ? '已開啟：這輪會先上網查證再聊' : '這輪請她幫忙上網查資料'}
          aria-label="切換上網查資料"
        >
          <Search size={17} />
        </button>

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          value={input}
          placeholder={
            searchMode ? `想請 ${pet.name} 順手查什麼？` : `跟 ${pet.name} 說句話…`
          }
          onFocus={() => {
            if (sheetSnap === 'peek') onChangeSheetSnap('half')
          }}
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
          disabled={isReplying || (input.trim().length === 0 && pendingImages.length === 0)}
          aria-label="傳送訊息"
        >
          <SendHorizontal size={18} />
        </button>
      </div>
    </section>
  )
}
