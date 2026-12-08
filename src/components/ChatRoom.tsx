import {
  ArrowDown,
  BookOpen,
  Compass,
  Droplets,
  Home,
  ImagePlus,
  Moon,
  Plus,
  Search,
  SendHorizontal,
  Settings,
  Star,
  Wrench,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { memo, useMemo, useRef, useState } from 'react'
import { getBondStage } from '../services/bondStages'
import { hapticLight } from '../services/nativeBridge'
import type { ActiveTrip, ChatArchiveDigest, ChatImage, ChatTurn, PetProfile } from '../types/pet'
import { formatShortTime } from '../utils/id'
import { compressImageFile } from '../utils/image'
import { ChatHistoryTools, type ChatFilterKind } from './chat/ChatHistoryTools'
import { useChatScrollPin } from './chat/useChatScrollPin'

const INITIAL_VISIBLE_TURNS = 28
const LOAD_MORE_STEP = 30

interface ChatRoomProps {
  pet: PetProfile
  turns: ChatTurn[]
  archives?: ChatArchiveDigest[]
  activeTrip: ActiveTrip | null
  isReplying: boolean
  isSearching: boolean
  hasApiKey: boolean
  ttsEnabled: boolean
  speakingTurnId: string | null
  onSend: (text: string, images: ChatImage[], forceSearch: boolean) => void
  onSpeakTurn: (turnId: string, text: string) => void
  onStopSpeech: () => void
  onToggleLikeTurn: (turnId: string) => void
  onToggleFixTurn?: (turnId: string) => void
  onUndoToolChip?: (turnId: string, chipId: string) => void
  onArchiveOldTurns?: () => void
  onBackHome: () => void
  onOpenSettings: () => void
  onQuickWater: () => void
  onQuickSleep: () => void
  onOpenOuting: () => void
  onOpenDiary: () => void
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

export const ChatRoom = memo(function ChatRoom({
  pet,
  turns,
  archives = [],
  activeTrip,
  isReplying,
  isSearching,
  hasApiKey,
  ttsEnabled,
  speakingTurnId,
  onSend,
  onSpeakTurn,
  onStopSpeech,
  onToggleLikeTurn,
  onToggleFixTurn,
  onUndoToolChip,
  onArchiveOldTurns,
  onBackHome,
  onOpenSettings,
  onQuickWater,
  onQuickSleep,
  onOpenOuting,
  onOpenDiary,
}: ChatRoomProps) {
  const [input, setInput] = useState('')
  const [pendingImages, setPendingImages] = useState<ChatImage[]>([])
  const [searchMode, setSearchMode] = useState(false)
  const [quickDockOpen, setQuickDockOpen] = useState(false)
  const [toolsOpen, setToolsOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState<ChatFilterKind>('all')
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_TURNS)
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null)
  const [expandedChipId, setExpandedChipId] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const stage = getBondStage(pet.bond)
  const isFiltering = historyQuery.trim().length > 0 || historyFilter !== 'all'

  const filteredTurns = useMemo(() => {
    const q = historyQuery.trim().toLowerCase()
    if (!q && historyFilter === 'all') return turns
    return turns.filter((t) => {
      if (historyFilter === 'liked' && !t.liked) return false
      if (historyFilter === 'photos' && (!t.images || t.images.length === 0)) return false
      if (historyFilter === 'proactive' && !t.isProactive) return false
      if (q) {
        const joined = t.bubbles.join(' ').toLowerCase()
        if (!joined.includes(q)) return false
      }
      return true
    })
  }, [turns, historyQuery, historyFilter])

  const displayedTurns = useMemo(() => {
    if (isFiltering || filteredTurns.length <= visibleCount) return filteredTurns
    return filteredTurns.slice(-visibleCount)
  }, [filteredTurns, isFiltering, visibleCount])

  const hiddenCount = isFiltering ? 0 : Math.max(0, filteredTurns.length - displayedTurns.length)
  const lastTurn = displayedTurns[displayedTurns.length - 1]
  const lastTurnKey = lastTurn
    ? `${lastTurn.id}:${lastTurn.bubbles.length}:${lastTurn.isPending ? 1 : 0}:${lastTurn.toolChips?.length ?? 0}`
    : ''

  const {
    scrollRef,
    composerRef,
    showScrollBottom,
    handleScroll,
    forcePinBottom,
    setComposerFocused,
    scrollToBottom,
    preserveScrollOnPrepend,
    handleMediaLoaded,
  } = useChatScrollPin({
    turnCount: displayedTurns.length,
    lastTurnKey,
    isReplying,
    pendingImageCount: pendingImages.length,
  })

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    for (const file of Array.from(files).slice(0, 2)) {
      const compressed = await compressImageFile(file)
      if (compressed) {
        setPendingImages((prev) => [...prev.slice(-1), compressed])
      }
    }
    if (fileRef.current) fileRef.current.value = ''
    forcePinBottom()
  }

  const submit = () => {
    const clean = input.trim()
    if ((!clean && pendingImages.length === 0) || isReplying) return
    void hapticLight()
    if (isFiltering) {
      setHistoryQuery('')
      setHistoryFilter('all')
    }
    setInput('')
    setPendingImages([])
    setSearchMode(false)
    setQuickDockOpen(false)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
    forcePinBottom()
    onSend(clean, pendingImages, searchMode)
  }

  const liveSubtitle = isSearching
    ? '悄悄上網查資料中…'
    : isReplying
      ? '正在打字中…'
      : activeTrip
        ? `🎒 正在「${activeTrip.spotName}」散步`
        : `Lv.${stage.level} ${stage.title}`

  return (
    <section className="chat-fullscreen-view" aria-label="聊天室">
      {/* Frosted Native Chat Header */}
      <header className="chat-top-header">
        <button
          type="button"
          className="chat-header-profile"
          onClick={() => {
            void hapticLight()
            onBackHome()
          }}
          title="回到小窩看看她"
        >
          <span className="chat-header-avatar-wrap">
            <img src="./models/ug/icon.png" alt={pet.name} className="chat-header-avatar" />
            <span className={`chat-online-dot ${activeTrip ? 'away' : ''}`} aria-hidden="true" />
          </span>
          <div className="chat-header-meta">
            <span className="chat-header-name">{pet.name}</span>
            <span className="chat-header-status">{liveSubtitle}</span>
          </div>
        </button>

        <div className="chat-header-actions">
          {(turns.length > 0 || archives.length > 0) && (
            <button
              type="button"
              className={`room-icon-orb ${toolsOpen || isFiltering ? 'attention' : ''}`}
              onClick={() => {
                void hapticLight()
                setToolsOpen((v) => !v)
              }}
              aria-label="搜尋與整理聊天紀錄"
              title="搜尋／篩選／封存舊對話"
            >
              <Search size={15} />
            </button>
          )}
          <button
            type="button"
            className="room-icon-orb"
            onClick={() => {
              void hapticLight()
              onBackHome()
            }}
            aria-label="回到小窩"
            title="回到小窩"
          >
            <Home size={16} />
          </button>
          <button
            type="button"
            className={`room-icon-orb ${!hasApiKey ? 'attention' : ''}`}
            onClick={onOpenSettings}
            aria-label="開啟設定"
            title={hasApiKey ? '設定' : '填入 Gemini API Key'}
          >
            <Settings size={16} />
          </button>
        </div>
      </header>

      <ChatHistoryTools
        open={toolsOpen}
        query={historyQuery}
        onChangeQuery={setHistoryQuery}
        filter={historyFilter}
        onChangeFilter={setHistoryFilter}
        totalTurns={turns.length}
        archives={archives}
        onArchiveOldTurns={onArchiveOldTurns}
        onClose={() => setToolsOpen(false)}
      />

      {!hasApiKey && (
        <div className="demo-banner">
          <span>目前是本地體驗模式，貼上免費 Gemini API Key 就能跟她自然聊起來</span>
          <button type="button" className="demo-banner-link" onClick={onOpenSettings}>
            填入 Key
          </button>
        </div>
      )}

      <div className="chat-scroll-shell">
        <div ref={scrollRef} className="chat-scroll" onScroll={handleScroll}>
          {(hiddenCount > 0 || (onArchiveOldTurns && turns.length >= 60 && !isFiltering)) && (
            <div className="chat-load-older-wrap">
              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="chat-load-older-btn"
                  onClick={() =>
                    preserveScrollOnPrepend(() =>
                      setVisibleCount((prev) => prev + LOAD_MORE_STEP)
                    )
                  }
                >
                  ⬆️ 載入更早的對話（還有 {hiddenCount} 則）
                </button>
              )}
              {onArchiveOldTurns && turns.length >= 60 && !isFiltering && (
                <button
                  type="button"
                  className="chat-archive-nudge"
                  onClick={onArchiveOldTurns}
                >
                  🧹 對話變多了，一鍵封存舊紀錄
                </button>
              )}
            </div>
          )}

          {displayedTurns.length === 0 ? (
            isFiltering ? (
              <div className="chat-empty">
                <h2 className="chat-empty-title">找不到符合條件的對話</h2>
                <p className="chat-empty-desc">換個關鍵字或清除篩選條件看看喔。</p>
              </div>
            ) : (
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
            )
          ) : (
            displayedTurns.map((turn, turnIdx) => {
              const prevTurn = turnIdx > 0 ? displayedTurns[turnIdx - 1] : null
              const showTimeDivider =
                prevTurn !== null && turn.createdAt - prevTurn.createdAt > 45 * 60_000
              const spokenFull = turn.bubbles.join('，')
              const isThisSpeaking = speakingTurnId === turn.id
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
                            onClick={() => setPreviewPhotoUrl(img.previewUrl)}
                            aria-label="放大檢視照片"
                          >
                            <img
                              src={img.previewUrl}
                              alt="分享的照片"
                              className="turn-photo"
                              onLoad={handleMediaLoaded}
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
                        }`}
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

                    {!turn.isPending && turn.toolChips && turn.toolChips.length > 0 && (
                      <div className="whisper-chip-row" aria-label="順手完成的小動作">
                        {turn.toolChips.map((chip) => {
                          const expanded = expandedChipId === chip.id && Boolean(chip.detail)
                          return (
                            <div key={chip.id} className="whisper-chip-wrap">
                              <span className={`whisper-chip ${chip.undone ? 'undone' : ''}`}>
                                <button
                                  type="button"
                                  className="whisper-chip-main"
                                  onClick={() => {
                                    if (!chip.detail) return
                                    setExpandedChipId((cur) => (cur === chip.id ? null : chip.id))
                                  }}
                                  aria-expanded={chip.detail ? expanded : undefined}
                                >
                                  <span>{chip.icon}</span>
                                  <span>{chip.undone ? `已撤銷 · ${chip.label}` : chip.label}</span>
                                </button>
                                {!chip.undone && chip.undoAction && onUndoToolChip && (
                                  <button
                                    type="button"
                                    className="whisper-chip-undo"
                                    onClick={() => {
                                      void hapticLight()
                                      onUndoToolChip(turn.id, chip.id)
                                    }}
                                    aria-label={`撤銷 ${chip.label}`}
                                  >
                                    撤銷
                                  </button>
                                )}
                              </span>
                              {expanded && chip.detail && (
                                <div className="whisper-chip-detail">{chip.detail}</div>
                              )}
                            </div>
                          )
                        })}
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
                        {turn.role === 'assistant' && !turn.isError && spokenFull.trim() && onToggleFixTurn && (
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
            })
          )}
        </div>

        {showScrollBottom && (
          <button
            type="button"
            className="scroll-bottom-fab"
            onClick={() => {
              void hapticLight()
              scrollToBottom(true)
            }}
            aria-label="回到最新訊息"
          >
            <ArrowDown size={15} />
            <span>回到最新</span>
          </button>
        )}
      </div>

      {/* Ergonomic Thumb-Zone Quick Action Dock */}
      {quickDockOpen && (
        <div className="quick-dock-bar" role="toolbar" aria-label="單手快捷功能">
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              onQuickWater()
              setQuickDockOpen(false)
            }}
          >
            <Droplets size={13} /> 喝水 +250ml
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onOpenOuting()
            }}
          >
            <Compass size={13} /> 外面看看
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onQuickSleep()
            }}
          >
            <Moon size={13} /> 晚安陪睡
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onOpenDiary()
            }}
          >
            <BookOpen size={13} /> 小手帳
          </button>
        </div>
      )}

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

      <div ref={composerRef} className="chat-composer">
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
          className={`composer-tool-btn ${quickDockOpen ? 'active rotate-plus' : ''}`}
          onClick={() => {
            void hapticLight()
            setQuickDockOpen((v) => !v)
          }}
          title="單手快捷（喝水／外出／陪睡／手帳）"
          aria-label="展開單手快捷功能"
          aria-expanded={quickDockOpen}
        >
          <Plus size={18} />
        </button>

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
            setQuickDockOpen(false)
            setComposerFocused(true)
          }}
          onBlur={() => {
            setComposerFocused(false)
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

      {previewPhotoUrl && (
        <div
          className="postcard-lightbox"
          onClick={() => setPreviewPhotoUrl(null)}
          role="dialog"
          aria-label="照片放大檢視"
        >
          <div className="photo-preview-wrap" onClick={(e) => e.stopPropagation()}>
            <img src={previewPhotoUrl} alt="聊天照片放大檢視" className="photo-preview-img" />
            <button
              type="button"
              className="btn-secondary"
              style={{ alignSelf: 'center', marginTop: 10 }}
              onClick={() => setPreviewPhotoUrl(null)}
            >
              關閉預覽
            </button>
          </div>
        </div>
      )}
    </section>
  )
})
