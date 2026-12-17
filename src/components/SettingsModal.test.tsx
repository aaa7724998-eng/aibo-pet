// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../config/models'
import { createInitialPetState } from '../services/storage'
import { SettingsModal } from './SettingsModal'

afterEach(cleanup)

function renderModal(open: boolean, withTraining = true, developerMode = false) {
  const spies = {
    onExportBackup: vi.fn(),
    onExportTraining: vi.fn(),
  }
  const pet = createInitialPetState(1_700_000_000_000).pet
  const utils = render(
    <SettingsModal
      open={open}
      settings={{ ...DEFAULT_SETTINGS, developerMode }}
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

  it('fires export backup and hides Alpaca/Prompt developer controls by default', () => {
    const { spies } = renderModal(true, true, false)
    expect(screen.getByRole('dialog', { name: '設定' })).toBeTruthy()
    fireEvent.click(screen.getByText(/匯出備份 JSON/))
    expect(spies.onExportBackup).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/匯出微調資料/)).toBeNull()
    expect(screen.queryByText(/檢視系統提示詞/)).toBeNull()
  })

  it('fires export training callback when developerMode is enabled', () => {
    const { spies } = renderModal(true, true, true)
    fireEvent.click(screen.getByText(/匯出微調資料/))
    expect(spies.onExportTraining).toHaveBeenCalledTimes(1)
  })

  it('hides the training export button when callback is omitted even in developerMode', () => {
    renderModal(true, false, true)
    expect(screen.queryByText(/匯出微調資料/)).toBeNull()
  })

  it('changes life rhythm mode and shows standby/off-duty controls when shift_standby is active', () => {
    const onUpdateSettings = vi.fn()
    const pet = createInitialPetState(1_700_000_000_000).pet
    const { rerender } = render(
      <SettingsModal
        open
        settings={{ ...DEFAULT_SETTINGS, lifeRhythm: 'standard', shiftDutyState: 'auto' }}
        pet={pet}
        memories={[]}
        onClose={vi.fn()}
        onUpdateSettings={onUpdateSettings}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
        onClearChat={vi.fn()}
        onResetAll={vi.fn()}
        onToast={vi.fn()}
      />
    )

    expect(screen.queryByRole('button', { name: /備勤中/ })).toBeNull()
    fireEvent.change(screen.getByLabelText('生活作息節律'), {
      target: { value: 'shift_standby' },
    })
    expect(onUpdateSettings).toHaveBeenCalledWith({ lifeRhythm: 'shift_standby' })

    rerender(
      <SettingsModal
        open
        settings={{ ...DEFAULT_SETTINGS, lifeRhythm: 'shift_standby', shiftDutyState: 'auto' }}
        pet={pet}
        memories={[]}
        onClose={vi.fn()}
        onUpdateSettings={onUpdateSettings}
        onExportBackup={vi.fn()}
        onImportBackup={vi.fn()}
        onClearChat={vi.fn()}
        onResetAll={vi.fn()}
        onToast={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /備勤中/ }))
    expect(onUpdateSettings).toHaveBeenCalledWith({ shiftDutyState: 'on_duty' })
    expect(screen.getByRole('button', { name: /排休中/ })).toBeTruthy()
  })
})
