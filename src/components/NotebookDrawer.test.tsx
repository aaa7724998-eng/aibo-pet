// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialPetState } from '../services/storage'
import type { MemoryNote, WishItem } from '../types/pet'
import { NotebookDrawer, type NotebookTab } from './NotebookDrawer'

afterEach(cleanup)

function Harness({
  developerMode = false,
  memories = [],
  wishlist = [],
  petBond,
  firstMetAt,
  spies,
}: {
  developerMode?: boolean
  memories?: MemoryNote[]
  wishlist?: WishItem[]
  petBond?: number
  firstMetAt?: number
  spies: {
    onAddWish: (text: string, owner: 'aibo' | 'user') => void
    onSproutWish?: () => void
    onAddMemory?: (text: string, category?: string, subject?: string) => void
    onToggleMemoryTier?: (id: string) => void
    onOrganizeMemories?: () => void
    onConsolidateMemories?: () => void
    onRebuildMathMemories?: (subject?: string) => void
  }
}) {
  const [tab, setTab] = useState<NotebookTab>('diary')
  const appState = createInitialPetState(firstMetAt ?? 1_700_000_000_000)
  if (typeof petBond === 'number') appState.pet.bond = petBond
  if (typeof firstMetAt === 'number') appState.pet.firstMetAt = firstMetAt
  return (
    <NotebookDrawer
      open
      activeTab={tab}
      onChangeTab={setTab}
      hasApiKey
      developerMode={developerMode}
      onOpenSettings={vi.fn()}
      appState={appState}
      pet={appState.pet}
      memories={memories}
      diary={[]}
      unreadDiaryCount={0}
      autoDiaryEnabled
      postcards={[]}
      souvenirs={[]}
      unreadPostcardCount={0}
      wishlist={wishlist}
      likedTurns={[]}
      isWritingDiary={false}
      isBackfillingVectors={false}
      canUseVectorEmbed={false}
      onClose={vi.fn()}
      onUpdateOwnerName={vi.fn()}
      onUpdatePetName={vi.fn()}
      onAddMemory={spies.onAddMemory ?? vi.fn()}
      onDeleteMemory={vi.fn()}
      onToggleMemoryTier={spies.onToggleMemoryTier ?? vi.fn()}
      onBackfillVectors={vi.fn()}
      onConsolidateMemories={spies.onConsolidateMemories ?? vi.fn()}
      onOrganizeMemories={spies.onOrganizeMemories ?? vi.fn()}
      onRebuildMathMemories={spies.onRebuildMathMemories ?? vi.fn()}
      onExportMarkdown={vi.fn()}
      onCopyText={vi.fn()}
      onAddWish={spies.onAddWish}
      onToggleWishDone={vi.fn()}
      onDeleteWish={vi.fn()}
      onSproutWish={spies.onSproutWish}
      onToggleLikeTurn={vi.fn()}
      onWriteDiary={vi.fn()}
      onDeleteDiary={vi.fn()}
      onReplyDiary={vi.fn()}
      onMarkDiariesRead={vi.fn()}
      onMarkPostcardsRead={vi.fn()}
      onSavePostcard={vi.fn()}
      onDeletePostcard={vi.fn()}
      onOpenOuting={vi.fn()}
    />
  )
}

describe('NotebookDrawer', () => {
  it('switches tabs and shows Resonance mood bars + memory rebuild controls in normal mode while hiding numeric engineering telemetry', () => {
    const sampleMemories = [
      { id: 'm1', text: '喜歡黑巧克力', source: 'auto' as const, subject: 'owner' as const, createdAt: 1000 },
      { id: 'm2', text: '週末愛喝手沖咖啡', source: 'auto' as const, subject: 'owner' as const, createdAt: 2000 },
    ]
    const onRebuildMathMemories = vi.fn()
    render(
      <Harness
        memories={sampleMemories}
        spies={{ onAddWish: vi.fn(), onRebuildMathMemories }}
      />
    )
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: /願望瓶/ }))
    expect(screen.getByRole('tab', { name: /願望瓶/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText(/願望瓶目前空空的/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: /記憶/ }))
    expect(screen.getByRole('tab', { name: /記憶/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByText(/願望瓶目前空空的/)).toBeNull()
    expect(screen.getByText(/Aibo 此刻的心境/)).toBeTruthy()
    expect(screen.getByText('暖度')).toBeTruthy()
    expect(screen.getByText('活力')).toBeTruthy()
    expect(screen.queryByText(/浮現張力/)).toBeNull()
    expect(screen.queryByRole('button', { name: /整理海馬迴連結/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /從對話重建記憶/ }))
    expect(onRebuildMathMemories).toHaveBeenCalledWith('owner')
  })

  it('adds a wish from the wishlist tab', () => {
    const onAddWish = vi.fn()
    render(<Harness spies={{ onAddWish }} />)
    fireEvent.click(screen.getByRole('tab', { name: /願望瓶/ }))
    const input = screen.getByRole('textbox')
    fireEvent.change(input, { target: { value: '一起去看海' } })
    fireEvent.click(screen.getByLabelText('加入願望'))
    expect(onAddWish).toHaveBeenCalledTimes(1)
    expect(onAddWish.mock.calls[0][0]).toBe('一起去看海')
  })

  it('exposes 整理小本本 and rebuilds pet memories cleanly in normal mode', () => {
    const onOrganizeMemories = vi.fn()
    const onRebuildMathMemories = vi.fn()
    render(<Harness spies={{ onAddWish: vi.fn(), onOrganizeMemories, onRebuildMathMemories }} />)
    fireEvent.click(screen.getByRole('tab', { name: /記憶/ }))

    fireEvent.click(screen.getByRole('button', { name: /整理小本本/ }))
    expect(onOrganizeMemories).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: /Aibo 的記憶/ }))
    fireEvent.click(screen.getByRole('button', { name: /從對話重建她的記憶/ }))
    expect(onRebuildMathMemories).toHaveBeenCalledWith('pet')
  })

  it('shows numeric resonance tension and remote LLM consolidation in developerMode', () => {
    const sampleMemories = [
      { id: 'm1', text: '喜歡黑巧克力', source: 'auto' as const, subject: 'owner' as const, createdAt: 1000 },
      { id: 'm2', text: '週末愛喝手沖咖啡', source: 'auto' as const, subject: 'owner' as const, createdAt: 2000 },
    ]
    const onAddMemory = vi.fn()
    const onConsolidateMemories = vi.fn()
    render(
      <Harness
        developerMode
        memories={sampleMemories}
        spies={{ onAddWish: vi.fn(), onAddMemory, onConsolidateMemories }}
      />
    )
    fireEvent.click(screen.getByRole('tab', { name: /海馬迴/ }))
    expect(screen.getByText(/情緒共鳴場/)).toBeTruthy()
    expect(screen.getByText(/浮現張力/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /整理海馬迴連結/ }))
    expect(onConsolidateMemories).toHaveBeenCalledTimes(1)

    const ownerBtn = screen.getByRole('button', { name: /我的記憶/ })
    const petBtn = screen.getByRole('button', { name: /Aibo 的記憶/ })
    expect(ownerBtn.getAttribute('aria-pressed')).toBe('true')
    expect(petBtn.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(petBtn)
    expect(petBtn.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/她此刻的小念頭/)).toBeTruthy()

    const petInput = screen.getByPlaceholderText(/手動幫 Aibo 記一條她的喜好/)
    fireEvent.change(petInput, { target: { value: '最愛吃草莓大福' } })
    fireEvent.click(screen.getByLabelText('新增她的記憶'))
    expect(onAddMemory).toHaveBeenCalledWith('最愛吃草莓大福', 'preference', 'pet')
  })

  it('suggests reinforced profile memories for one-tap core promotion in normal mode', () => {
    const onToggleMemoryTier = vi.fn()
    const memories: MemoryNote[] = [
      {
        id: 'm-stable-coffee',
        text: '週末早上喜歡喝冰美式',
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
        kind: 'profile',
        category: 'preference',
        reinforcements: 2,
        createdAt: Date.now() - 86_400_000,
      },
    ]
    render(<Harness memories={memories} spies={{ onAddWish: vi.fn(), onToggleMemoryTier }} />)
    fireEvent.click(screen.getByRole('tab', { name: /記憶/ }))

    expect(screen.getByRole('region', { name: '建議收進核心記憶' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /收進核心/ }))
    expect(onToggleMemoryTier).toHaveBeenCalledWith('m-stable-coffee')
  })

  it('folds stale episodes and superseded history items behind expandable summary toggle', () => {
    const now = Date.now()
    const memories: MemoryNote[] = [
      {
        id: 'm-active',
        text: '最愛喝無糖烏龍茶',
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
        kind: 'profile',
        category: 'preference',
        createdAt: now - 86_400_000,
      },
      {
        id: 'm-stale',
        text: '上個月去南港展覽館看展覽',
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
        kind: 'episode',
        category: 'event',
        createdAt: now - 25 * 86_400_000,
      },
      {
        id: 'm-old-sup',
        text: '以前都點半糖珍奶',
        source: 'auto',
        subject: 'owner',
        tier: 'archival',
        kind: 'profile',
        category: 'preference',
        supersededById: 'm-active',
        createdAt: now - 3 * 86_400_000,
      },
    ]

    render(<Harness memories={memories} spies={{ onAddWish: vi.fn() }} />)
    fireEvent.click(screen.getByRole('tab', { name: /記憶/ }))

    expect(screen.getByText('最愛喝無糖烏龍茶')).toBeTruthy()
    expect(screen.queryByText('上個月去南港展覽館看展覽')).toBeNull()
    expect(screen.queryByText('以前都點半糖珍奶')).toBeNull()

    const foldBtn = screen.getByRole('button', { name: /過往記事與歷史紀錄（2 條）/ })
    expect(foldBtn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(foldBtn)

    expect(screen.getByText('上個月去南港展覽館看展覽')).toBeTruthy()
    expect(screen.getByText('以前都點半糖珍奶')).toBeTruthy()
  })

  it('renders Lv.5+ companion rank and 30-day anniversary card in normal mode', () => {
    const thirtyDaysAgo = Date.now() - 29 * 86_400_000
    render(
      <Harness
        petBond={260}
        firstMetAt={thirtyDaysAgo}
        spies={{ onAddWish: vi.fn() }}
      />
    )
    fireEvent.click(screen.getByRole('tab', { name: /記憶/ }))

    expect(screen.getByRole('region', { name: '陪伴里程與紀念日' })).toBeTruthy()
    expect(screen.getByText(/Lv\.5 默契拍檔/)).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('滿月紀念')
    expect(screen.queryByText(/今日熟悉度/)).toBeNull()
  })

  it('shows organic origin label and triggers companion wish sprouting in WishlistTab', () => {
    const onSproutWish = vi.fn()
    const wishlist: WishItem[] = [
      {
        id: 'w-org',
        text: '想聽你推薦一首最近循環的歌',
        owner: 'aibo',
        done: false,
        origin: 'organic',
        createdAt: 1000,
      },
    ]
    render(
      <Harness
        wishlist={wishlist}
        spies={{ onAddWish: vi.fn(), onSproutWish }}
      />
    )
    fireEvent.click(screen.getByRole('tab', { name: /願望瓶/ }))

    expect(screen.getByText(/她自己長出來的心願/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /聽聽 Aibo 最近的新心願/ }))
    expect(onSproutWish).toHaveBeenCalledTimes(1)
  })
})
