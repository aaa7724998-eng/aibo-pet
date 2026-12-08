// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createInitialPetState } from '../services/storage'
import { NotebookDrawer, type NotebookTab } from './NotebookDrawer'

afterEach(cleanup)

function Harness({ spies }: { spies: { onAddWish: (text: string, owner: 'aibo' | 'user') => void } }) {
  const [tab, setTab] = useState<NotebookTab>('diary')
  const pet = createInitialPetState(1_700_000_000_000).pet
  return (
    <NotebookDrawer
      open
      activeTab={tab}
      onChangeTab={setTab}
      hasApiKey
      onOpenSettings={vi.fn()}
      pet={pet}
      memories={[]}
      diary={[]}
      unreadDiaryCount={0}
      autoDiaryEnabled
      postcards={[]}
      souvenirs={[]}
      unreadPostcardCount={0}
      wishlist={[]}
      likedTurns={[]}
      isWritingDiary={false}
      isBackfillingVectors={false}
      canUseVectorEmbed={false}
      onClose={vi.fn()}
      onUpdateOwnerName={vi.fn()}
      onUpdatePetName={vi.fn()}
      onSetBond={vi.fn()}
      onAddMemory={vi.fn()}
      onDeleteMemory={vi.fn()}
      onToggleMemoryTier={vi.fn()}
      onBackfillVectors={vi.fn()}
      onExportMarkdown={vi.fn()}
      onCopyText={vi.fn()}
      onAddWish={spies.onAddWish}
      onToggleWishDone={vi.fn()}
      onDeleteWish={vi.fn()}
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
  it('switches between the four tabs', () => {
    render(<Harness spies={{ onAddWish: vi.fn() }} />)
    const tabs = screen.getAllByRole('tab')
    expect(tabs).toHaveLength(4)
    expect(tabs[0].getAttribute('aria-selected')).toBe('true')

    fireEvent.click(screen.getByRole('tab', { name: /願望瓶/ }))
    expect(screen.getByRole('tab', { name: /願望瓶/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByText(/願望瓶目前空空的/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: /海馬迴/ }))
    expect(screen.getByRole('tab', { name: /海馬迴/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByText(/願望瓶目前空空的/)).toBeNull()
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

  it('shows separated Owner and Pet memory blocks inside the Memory tab', () => {
    render(<Harness spies={{ onAddWish: vi.fn() }} />)
    fireEvent.click(screen.getByRole('tab', { name: /海馬迴/ }))

    const ownerBtn = screen.getByRole('button', { name: /我的記憶/ })
    const petBtn = screen.getByRole('button', { name: /Aibo 的記憶/ })
    expect(ownerBtn.getAttribute('aria-pressed')).toBe('true')
    expect(petBtn.getAttribute('aria-pressed')).toBe('false')

    fireEvent.click(petBtn)
    expect(petBtn.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/未來啟用自動記錄/)).toBeTruthy()
  })
})
