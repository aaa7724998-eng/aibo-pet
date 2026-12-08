import { Download, Upload } from 'lucide-react'
import { useRef } from 'react'

interface Props {
  developerMode?: boolean
  onExportBackup: () => void
  onExportTraining?: () => void
  onImportBackup: (jsonText: string) => void
}

export function BackupSection({
  developerMode = false,
  onExportBackup,
  onExportTraining,
  onImportBackup,
}: Props) {
  const importRef = useRef<HTMLInputElement>(null)

  const handleImportFile = async (file: File | null) => {
    if (!file) return
    try {
      const text = await file.text()
      onImportBackup(text)
    } finally {
      if (importRef.current) importRef.current.value = ''
    }
  }

  return (
    <div className="field-group">
      <span className="field-label">備份與還原（本機安全儲存）</span>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn-secondary"
          onClick={onExportBackup}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Download size={14} /> 匯出備份 JSON
        </button>
        {developerMode && onExportTraining && (
          <button
            type="button"
            className="btn-secondary"
            onClick={onExportTraining}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
          >
            <Download size={14} /> 匯出微調資料（Alpaca）
          </button>
        )}
        <button
          type="button"
          className="btn-secondary"
          onClick={() => importRef.current?.click()}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
        >
          <Upload size={14} /> 匯入備份
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => void handleImportFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <span className="field-hint">
        {developerMode
          ? '匯出時會自動移除 API Key，安全換機不外洩。微調資料依 ★滿意／🛠待精修 標記，可搭配 Unsloth QLoRA 使用。'
          : '匯出時會包含全部聊天紀錄、記憶與手帳，並自動移除 API Key，安心換機不外洩。'}
      </span>
    </div>
  )
}
