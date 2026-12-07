// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../config/models'
import { createInitialPetState } from '../services/storage'
import { SettingsModal } from './SettingsModal'

afterEach(cleanup)

function renderModal(open: boolean, withTraining = true) {
  const spies = {
    onExportBackup: vi.fn(),
    onExportTraining: vi.fn(),
  }
  const pet = createInitialPetState(1_700_000_000_000).pet
  const utils = render(
    <SettingsModal
      open={open}
      settings={{ ...DEFAULT_SETTINGS }}
      pet={pet}
      memories={[]}
      onClose={vi.fn()}
      onUpdateSettings={vi.fn()}
      onExportBackup={spies.onExportBackup}
      onExportTraining={withTraining ? spies.onExportTraining : undefined}
      onImportBackup={vi.fn()}
      onClearChat={vi.fn()}
      onResetAll={vi.fn()}
      onToast={vi.fn()}
    />
  )
  return { ...utils, spies }
}

describe('SettingsModal', () => {
  it('renders nothing when open=false', () => {
    const { container } = renderModal(false)
    expect(container.firstChild).toBeNull()
  })

  it('fires export backup and export training callbacks', () => {
    const { spies } = renderModal(true)
    expect(screen.getByRole('dialog', { name: '設定' })).toBeTruthy()
    fireEvent.click(screen.getByText(/匯出備份 JSON/))
    fireEvent.click(screen.getByText(/匯出微調資料/))
    expect(spies.onExportBackup).toHaveBeenCalledTimes(1)
    expect(spies.onExportTraining).toHaveBeenCalledTimes(1)
  })

  it('hides the training export button when callback is omitted', () => {
    renderModal(true, false)
    expect(screen.queryByText(/匯出微調資料/)).toBeNull()
  })
})
