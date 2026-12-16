import { ArrowDown, Home, Search, Settings } from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { getBondStage } from '../services/bondStages'
import { hapticLight } from '../services/nativeBridge'
import type { ActiveTrip, ChatArchiveDigest, ChatImage, ChatTurn, PetProfile } from '../types/pet'
import { ChatComposer } from './chat/ChatComposer'
import { ChatHistoryTools, type ChatFilterKind } from './chat/ChatHistoryTools'
import { ChatTurnList } from './chat/ChatTurnList'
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
  developerMode?: boolean
  olderTurnsCount?: number
  isLoadingOlderTurns?: boolean
  speakingTurnId: string | null
  onSend: (text: string, images: ChatImage[], forceSearch: boolean) => void
  onLoadOlderTurns?: () => void
  onLoadAllTurnsForSearch?: () => void
  onSpeakTurn: (turnId: string, text: string) => void
  onStopSpeech: () => void
  onToggleLikeTurn: (turnId: string) => void
  onToggleFixTurn?: (turnId: string) => void
  onUndoToolChip?: (turnId: string, chipId: string) => void
  onShowToast?: (message: string) => void
  onArchiveOldTurns?: () => void
  onBackHome: () => void
  onOpenSettings: () => void
  onQuickWater: () => void
  onQuickSleep: () => void
  onOpenOuting: () => void
  onOpenDiary: () => void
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
  developerMode = false,
  olderTurnsCount = 0,
  isLoadingOlderTurns = false,
  speakingTurnId,
  onSend,
  onLoadOlderTurns,
  onLoadAllTurnsForSearch,
  onSpeakTurn,
  onStopSpeech,
  onToggleLikeTurn,
  onToggleFixTurn,
  onUndoToolChip,
  onShowToast,
  onArchiveOldTurns,
  onBackHome,
  onOpenSettings,
  onQuickWater,
  onQuickSleep,
  onOpenOuting,
  onOpenDiary,
}: ChatRoomProps) {
  const [pendingImages, setPendingImages] = useState<ChatImage[]>([])
  const [toolsOpen, setToolsOpen] = useState(false)
  const [historyQuery, setHistoryQuery] = useState('')
  const [historyFilter, setHistoryFilter] = useState<ChatFilterKind>('all')
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_TURNS)
  const [previewPhotoUrl, setPreviewPhotoUrl] = useState<string | null>(null)

  const stage = getBondStage(pet.bond)
  const isFiltering = historyQuery.trim().length > 0 || historyFilter !== 'all'

  useEffect(() => {
    if (isFiltering && olderTurnsCount > 0 && !isLoadingOlderTurns) {
      onLoadAllTurnsForSearch?.()
    }
  }, [isFiltering, olderTurnsCount, isLoadingOlderTurns, onLoadAllTurnsForSearch])

  const filteredTurns = useMemo(() => {
    const q = historyQuery.trim().toLowerCase()
    if (!q && historyFilter === 'all') return turns
    return turns.filter((t) => {
      if (historyFilter === 'liked' && !t.liked) return false
      if (historyFilter === 'photos' && (!t.images || t.images.length === 0)) return false
      if (historyFilter === 'proactive' && !t.isProactive) return false
      if (q) {
        const joined = `${t.bubbles.join(' ')} ${t.imageCaption ?? ''}`.toLowerCase()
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
  const totalHiddenCount = isFiltering ? 0 : hiddenCount + Math.max(0, olderTurnsCount)
  const totalStoredTurns = turns.length + Math.max(0, olderTurnsCount)
  const lastTurn = displayedTurns[displayedTurns.length - 1]
  const lastTurnTextLen = lastTurn
    ? lastTurn.bubbles.reduce((sum, b) => sum + b.length, 0)
    : 0
  const lastTurnKey = lastTurn
    ? `${lastTurn.id}:${lastTurn.bubbles.length}:${lastTurnTextLen}:${lastTurn.isPending ? 1 : 0}:${lastTurn.toolChips?.length ?? 0}`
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

  const handleLoadOlderClick = () => {
    if (hiddenCount > 0) {
      preserveScrollOnPrepend(() => setVisibleCount((prev) => prev + LOAD_MORE_STEP))
      return
    }
    if (olderTurnsCount > 0 && onLoadOlderTurns && !isLoadingOlderTurns) {
      preserveScrollOnPrepend(() => {
        setVisibleCount((prev) => prev + 50)
        onLoadOlderTurns()
      })
    }
  }

  const handleAddPendingImages = useCallback(
    (picked: ChatImage[]) => {
      setPendingImages((prev) => [...prev, ...picked].slice(-2))
      forcePinBottom()
    },
    [forcePinBottom]
  )

  const handleRemovePendingImage = useCallback((id: string) => {
    setPendingImages((prev) => prev.filter((p) => p.id !== id))
  }, [])

  const handleSubmitMessage = useCallback(
    (clean: string, searchMode: boolean) => {
      if (isFiltering) {
        setHistoryQuery('')
        setHistoryFilter('all')
      }
      const imagesToSend = pendingImages
      setPendingImages([])
      forcePinBottom()
      onSend(clean, imagesToSend, searchMode)
    },
    [forcePinBottom, isFiltering, onSend, pendingImages]
  )

  const handleSendStarter = useCallback(
    (text: string) => {
      onSend(text, [], false)
    },
    [onSend]
  )

  const liveSubtitle = isSearching
    ? '悄悄上網查資料中…'
    : isReplying
      ? '正在打字中…'
      : activeTrip
        ? `🎒 正在「${activeTrip.spotName}」散步`
        : stage.title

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
          {(totalStoredTurns > 0 || archives.length > 0) && (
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
        totalTurns={totalStoredTurns}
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
          {(totalHiddenCount > 0 || (onArchiveOldTurns && totalStoredTurns >= 60 && !isFiltering)) && (
            <div className="chat-load-older-wrap">
              {totalHiddenCount > 0 && (
                <button
                  type="button"
                  className="chat-load-older-btn"
                  disabled={isLoadingOlderTurns}
                  onClick={handleLoadOlderClick}
                >
                  {isLoadingOlderTurns
                    ? '⏳ 載入更早的對話中…'
                    : `⬆️ 載入更早的對話（還有 ${totalHiddenCount} 則）`}
                </button>
              )}
              {onArchiveOldTurns && totalStoredTurns >= 60 && !isFiltering && (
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

          <ChatTurnList
            pet={pet}
            stageLevel={stage.level}
            stageTitle={stage.title}
            starterPrompts={stage.starterPrompts}
            turns={displayedTurns}
            isFiltering={isFiltering}
            isReplying={isReplying}
            isSearching={isSearching}
            ttsEnabled={ttsEnabled}
            developerMode={developerMode}
            speakingTurnId={speakingTurnId}
            onSendStarter={handleSendStarter}
            onSpeakTurn={onSpeakTurn}
            onStopSpeech={onStopSpeech}
            onToggleLikeTurn={onToggleLikeTurn}
            onToggleFixTurn={onToggleFixTurn}
            onUndoToolChip={onUndoToolChip}
            onShowToast={onShowToast}
            onPreviewPhoto={setPreviewPhotoUrl}
            onMediaLoaded={handleMediaLoaded}
          />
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

      <ChatComposer
        composerRef={composerRef}
        petName={pet.name}
        isReplying={isReplying}
        pendingImages={pendingImages}
        onAddPendingImages={handleAddPendingImages}
        onRemovePendingImage={handleRemovePendingImage}
        onSubmitMessage={handleSubmitMessage}
        onFocusChange={setComposerFocused}
        onShowToast={onShowToast}
        onQuickWater={onQuickWater}
        onQuickSleep={onQuickSleep}
        onOpenOuting={onOpenOuting}
        onOpenDiary={onOpenDiary}
      />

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
