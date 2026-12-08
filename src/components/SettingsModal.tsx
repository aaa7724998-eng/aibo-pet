import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { testApiConnection } from '../services/aiClient'
import { loadDailyUsage, resetDailyUsage, subscribeDailyUsage } from '../services/usageTracker'
import type { MemoryNote, PetProfile, PetSettings } from '../types/pet'
import { BackupSection } from './settings/BackupSection'
import { DangerZone } from './settings/DangerZone'
import { ModelApiSection } from './settings/ModelApiSection'
import { NativeCompanionSection } from './settings/NativeCompanionSection'
import { AppearanceSection, BehaviorSection, VoiceSection } from './settings/PreferencesSection'
import { PromptViewerSection } from './settings/PromptViewerSection'
import { UsageQuotaCard } from './settings/UsageQuotaCard'
import { useNativeCompanion } from './settings/useNativeCompanion'

interface SettingsModalProps {
  open: boolean
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  onClose: () => void
  onUpdateSettings: (patch: Partial<PetSettings>) => void
  onExportBackup: () => void
  onExportTraining?: () => void
  onImportBackup: (jsonText: string) => void
  onClearChat: () => void
  onResetAll: () => void
  onToast: (msg: string) => void
}

export function SettingsModal({
  open,
  settings,
  pet,
  memories,
  onClose,
  onUpdateSettings,
  onExportBackup,
  onExportTraining,
  onImportBackup,
  onClearChat,
  onResetAll,
  onToast,
}: SettingsModalProps) {
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)
  const [usage, setUsage] = useState(() => loadDailyUsage())
  const native = useNativeCompanion({ open, pet, onUpdateSettings, onToast })

  useEffect(() => {
    return subscribeDailyUsage(() => setUsage(loadDailyUsage()))
  }, [])

  if (!open) return null

  const handleTest = async () => {
    setTesting(true)
    setTestResult('')
    try {
      const msg = await testApiConnection(settings)
      setTestResult(msg)
    } catch (err) {
      setTestResult(err instanceof Error ? err.message : '連線測試失敗')
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="overlay-backdrop sheet-backdrop" onClick={onClose}>
      <div className="modal-panel bottom-sheet-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="設定">
        <div className="modal-sheet-grip" aria-hidden="true" />
        <div className="panel-header">
          <h2 className="panel-title">連線與偏好設定</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="panel-body">
          {/* Android Native Companion Controls */}
          <NativeCompanionSection settings={settings} native={native} onToast={onToast} />

          <ModelApiSection
            settings={settings}
            testing={testing}
            testResult={testResult}
            onUpdateSettings={onUpdateSettings}
            onTest={() => void handleTest()}
          />

          <UsageQuotaCard
            settings={settings}
            usage={usage}
            onReset={() => setUsage(resetDailyUsage())}
          />

          <BehaviorSection settings={settings} onUpdateSettings={onUpdateSettings} />
          <VoiceSection settings={settings} onUpdateSettings={onUpdateSettings} />
          <AppearanceSection settings={settings} onUpdateSettings={onUpdateSettings} />

          <BackupSection
            developerMode={Boolean(settings.developerMode)}
            onExportBackup={onExportBackup}
            onExportTraining={onExportTraining}
            onImportBackup={onImportBackup}
          />

          {settings.developerMode && (
            <PromptViewerSection
              show={showPrompt}
              onToggle={() => setShowPrompt((v) => !v)}
              pet={pet}
              memories={memories}
            />
          )}

          <DangerZone onClearChat={onClearChat} onResetAll={onResetAll} />
        </div>
      </div>
    </div>
  )
}
