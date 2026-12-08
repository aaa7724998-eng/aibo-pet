import { BookOpen, Heart, Image as ImageIcon, Settings, Sparkles } from 'lucide-react'
import { memo, startTransition, useState } from 'react'
import { BOND_STAGES, getBondStage } from '../services/bondStages'
import type {
  ChatTurn,
  DiaryEntry,
  MemoryCategory,
  MemoryNote,
  PetAppState,
  PetProfile,
  PostcardItem,
  SouvenirItem,
  WishItem,
} from '../types/pet'
import { AlbumTab } from './notebook/AlbumTab'
import { DiaryTab } from './notebook/DiaryTab'
import { MemoryTab } from './notebook/MemoryTab'
import { PostcardLightbox } from './notebook/PostcardLightbox'
import { WishlistTab } from './notebook/WishlistTab'

export type NotebookTab = 'memory' | 'diary' | 'album' | 'wishlist'

interface NotebookDrawerProps {
  open: boolean
  activeTab: NotebookTab
  onChangeTab: (tab: NotebookTab) => void
  hasApiKey: boolean
  onOpenSettings: () => void
  appState?: PetAppState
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
  isConsolidatingMemories?: boolean
  canUseVectorEmbed: boolean
  onClose: () => void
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

export const NotebookDrawer = memo(function NotebookDrawer({
  open,
  activeTab: tab,
  onChangeTab: setTab,
  hasApiKey,
  onOpenSettings,
  appState,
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
  isConsolidatingMemories,
  canUseVectorEmbed,
  onClose,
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

  if (!open) return null

  const currentStage = getBondStage(pet.bond)

  const handleSwitchTab = (next: NotebookTab) => {
    startTransition(() => setTab(next))
    if (next === 'diary' && unreadDiaryCount > 0) {
      window.setTimeout(onMarkDiariesRead, 350)
    }
    if (next === 'album' && unreadPostcardCount > 0) {
      window.setTimeout(onMarkPostcardsRead, 350)
    }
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
            <MemoryTab
              appState={appState}
              pet={pet}
              memories={memories}
              diary={diary}
              likedTurns={likedTurns}
              isBackfillingVectors={isBackfillingVectors}
              isConsolidatingMemories={isConsolidatingMemories}
              canUseVectorEmbed={canUseVectorEmbed}
              newNote={newNote}
              setNewNote={setNewNote}
              newCategory={newCategory}
              setNewCategory={setNewCategory}
              catFilter={catFilter}
              setCatFilter={setCatFilter}
              pendingStageSwitch={pendingStageSwitch}
              setPendingStageSwitch={setPendingStageSwitch}
              onUpdateOwnerName={onUpdateOwnerName}
              onUpdatePetName={onUpdatePetName}
              onSetBond={onSetBond}
              onAddMemory={onAddMemory}
              onDeleteMemory={onDeleteMemory}
              onToggleMemoryTier={onToggleMemoryTier}
              onBackfillVectors={onBackfillVectors}
              onConsolidateMemories={onConsolidateMemories}
              onRebuildMathMemories={onRebuildMathMemories}
              onTriggerProactiveChat={onTriggerProactiveChat}
              onExportMarkdown={onExportMarkdown}
              onCopyText={onCopyText}
              onToggleLikeTurn={onToggleLikeTurn}
            />
          )}

          {tab === 'diary' && (
            <DiaryTab
              pet={pet}
              diary={diary}
              autoDiaryEnabled={autoDiaryEnabled}
              isWritingDiary={isWritingDiary}
              replyDrafts={replyDrafts}
              setReplyDrafts={setReplyDrafts}
              editingReplyId={editingReplyId}
              setEditingReplyId={setEditingReplyId}
              onWriteDiary={onWriteDiary}
              onDeleteDiary={onDeleteDiary}
              onReplyDiary={onReplyDiary}
            />
          )}

          {tab === 'album' && (
            <AlbumTab
              postcards={postcards}
              souvenirs={souvenirs}
              onClose={onClose}
              onOpenOuting={onOpenOuting}
              onSelectCard={setLightboxCard}
            />
          )}

          {tab === 'wishlist' && (
            <WishlistTab
              pet={pet}
              wishlist={wishlist}
              wishText={wishText}
              setWishText={setWishText}
              wishOwner={wishOwner}
              setWishOwner={setWishOwner}
              onAddWish={onAddWish}
              onToggleWishDone={onToggleWishDone}
              onDeleteWish={onDeleteWish}
            />
          )}
          </div>
        </div>
      </div>

      {lightboxCard && (
        <PostcardLightbox
          card={lightboxCard}
          onCloseLightbox={() => setLightboxCard(null)}
          onSavePostcard={onSavePostcard}
          onDeletePostcard={onDeletePostcard}
        />
      )}
    </section>
  )
})
