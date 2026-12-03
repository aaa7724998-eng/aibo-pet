import { ChevronDown, ChevronUp, Download, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { GEMINI_MODELS, getActiveModelId } from '../config/models'
import { testApiConnection } from '../services/aiClient'
import { buildPetSystemPrompt } from '../services/promptBuilder'
import { isTtsSupported } from '../services/ttsService'
import {
  getTimeUntilPacificReset,
  loadDailyUsage,
  resetDailyUsage,
  subscribeDailyUsage,
} from '../services/usageTracker'
import type { MemoryNote, PetProfile, PetSettings } from '../types/pet'

interface SettingsModalProps {
  open: boolean
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  onClose: () => void
  onUpdateSettings: (patch: Partial<PetSettings>) => void
  onExportBackup: () => void
  onImportBackup: (jsonText: string) => void
  onClearChat: () => void
  onResetAll: () => void
}

export function SettingsModal({
  open,
  settings,
  pet,
  memories,
  onClose,
  onUpdateSettings,
  onExportBackup,
  onImportBackup,
  onClearChat,
  onResetAll,
}: SettingsModalProps) {
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)
  const [usage, setUsage] = useState(() => loadDailyUsage())
  const importRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return subscribeDailyUsage(() => setUsage(loadDailyUsage()))
  }, [])

  if (!open) return null

  const activeModel = getActiveModelId(settings)
  const activeKey = `${settings.provider}:${activeModel}`
  const activeUsage = usage.models[activeKey]
  const activeMeta = GEMINI_MODELS.find((m) => m.id === activeModel)
  const rpdLimit = activeMeta?.freeRpd
  const rpdPct = rpdLimit && activeUsage ? Math.min(100, Math.round((activeUsage.requests / rpdLimit) * 100)) : 0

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
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="設定">
        <div className="panel-header">
          <h2 className="panel-title">連線與偏好設定</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="panel-body">
          <div className="field-group">
            <span className="field-label">大腦來源</span>
            <div className="seg-tabs">
              <button
                type="button"
                className={`seg-tab ${settings.provider === 'gemini' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ provider: 'gemini' })}
              >
                Google Gemini（免費額度）
              </button>
              <button
                type="button"
                className={`seg-tab ${settings.provider === 'openai_compat' ? 'active' : ''}`}
                onClick={() => onUpdateSettings({ provider: 'openai_compat' })}
              >
                DeepSeek / 相容 API
              </button>
            </div>
          </div>

          {settings.provider === 'gemini' ? (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="gemini-key">
                  Gemini API Key
                </label>
                <input
                  id="gemini-key"
                  type="password"
                  className="text-input"
                  value={settings.geminiApiKey}
                  onChange={(e) => onUpdateSettings({ geminiApiKey: e.target.value })}
                  placeholder="AIzaSy..."
                />
                <span className="field-hint">
                  可到{' '}
                  <a
                    href="https://aistudio.google.com/apikey"
                    target="_blank"
                    rel="noreferrer"
                    style={{ color: 'var(--accent)' }}
                  >
                    Google AI Studio
                  </a>{' '}
                  免費申請，金鑰只保存在本機瀏覽器。
                </span>
              </div>

              <div className="field-group">
                <span className="field-label">選擇模型</span>
                <div className="model-list">
                  {GEMINI_MODELS.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className={`model-card ${
                        settings.geminiModel === m.id && !settings.geminiCustomModel.trim()
                          ? 'selected'
                          : ''
                      }`}
                      onClick={() =>
                        onUpdateSettings({ geminiModel: m.id, geminiCustomModel: '' })
                      }
                    >
                      <span className="model-card-title">{m.label}</span>
                      <span className="model-card-note">{m.note}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="field-group">
                <label className="field-label" htmlFor="gemini-custom-model">
                  自訂模型 ID（選填）
                </label>
                <input
                  id="gemini-custom-model"
                  className="text-input"
                  value={settings.geminiCustomModel}
                  onChange={(e) => onUpdateSettings({ geminiCustomModel: e.target.value })}
                  placeholder="留空即使用上方選擇的模型"
                />
              </div>

              <div className="toggle-row">
                <div>
                  <div className="field-label">額度滿時自動切換備援模型</div>
                  <div className="field-hint">遇到 429 限流時自動改用 Flash-Lite / Gemma 繼續聊</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoFallbackOn429}
                  onChange={(e) => onUpdateSettings({ autoFallbackOn429: e.target.checked })}
                />
              </div>
            </>
          ) : (
            <>
              <div className="field-group">
                <label className="field-label" htmlFor="compat-url">
                  Base URL
                </label>
                <input
                  id="compat-url"
                  className="text-input"
                  value={settings.compatBaseUrl}
                  onChange={(e) => onUpdateSettings({ compatBaseUrl: e.target.value })}
                  placeholder="https://api.deepseek.com/v1"
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="compat-key">
                  API Key
                </label>
                <input
                  id="compat-key"
                  type="password"
                  className="text-input"
                  value={settings.compatApiKey}
                  onChange={(e) => onUpdateSettings({ compatApiKey: e.target.value })}
                  placeholder="sk-..."
                />
              </div>
              <div className="field-group">
                <label className="field-label" htmlFor="compat-model">
                  模型名稱
                </label>
                <input
                  id="compat-model"
                  className="text-input"
                  value={settings.compatModel}
                  onChange={(e) => onUpdateSettings({ compatModel: e.target.value })}
                  placeholder="deepseek-chat"
                />
              </div>
            </>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={() => void handleTest()}
              disabled={testing}
            >
              {testing ? '測試中…' : '測試連線'}
            </button>
            {testResult && <span className="field-hint">{testResult}</span>}
          </div>

          <div className="quota-card">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="field-label">今日免費額度紀錄（{usage.pacificDate}）</span>
              <button
                type="button"
                className="memory-del-btn"
                style={{ fontSize: 11.5 }}
                onClick={() => setUsage(resetDailyUsage())}
              >
                歸零
              </button>
            </div>
            <div className="field-hint" style={{ marginTop: 4 }}>
              目前模型 {activeModel}：已呼叫 {activeUsage?.requests ?? 0} 次
              {rpdLimit ? ` / 參考上限 ${rpdLimit} 次` : ''}
              {activeUsage?.totalTokens ? ` · ${activeUsage.totalTokens.toLocaleString()} tok` : ''}
            </div>
            {rpdLimit && (
              <div className="bond-track" style={{ marginTop: 6 }}>
                <div className="bond-fill" style={{ width: `${rpdPct}%` }} />
              </div>
            )}
            <div className="field-hint" style={{ marginTop: 5 }}>
              距離太平洋午夜重置約 {getTimeUntilPacificReset()}
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="temp-slider">
              語氣活潑度（Temperature：{settings.temperature.toFixed(2)}）
            </label>
            <input
              id="temp-slider"
              type="range"
              min={0.4}
              max={1.2}
              step={0.05}
              value={settings.temperature}
              onChange={(e) => onUpdateSettings({ temperature: Number(e.target.value) })}
            />
          </div>

          <div className="toggle-row">
            <div>
              <div className="field-label">背景靜默記住小事（含語義向量）</div>
              <div className="field-hint">聊完後才在背景更新小本本，不干擾主對話語氣</div>
            </div>
            <input
              type="checkbox"
              checked={settings.backgroundMemory}
              onChange={(e) => onUpdateSettings({ backgroundMemory: e.target.checked })}
            />
          </div>

          {isTtsSupported() && (
            <>
              <div className="toggle-row">
                <div>
                  <div className="field-label">語音朗讀與 Live2D 對嘴</div>
                  <div className="field-hint">在回覆時間旁顯示小喇叭，點一下就能聽她唸出來</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.ttsEnabled}
                  onChange={(e) => onUpdateSettings({ ttsEnabled: e.target.checked })}
                />
              </div>

              {settings.ttsEnabled && (
                <div className="toggle-row">
                  <div>
                    <div className="field-label">收到回覆時自動開口唸出</div>
                    <div className="field-hint">關閉時只會在你點擊小喇叭時發聲</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.ttsAutoSpeak}
                    onChange={(e) => onUpdateSettings({ ttsAutoSpeak: e.target.checked })}
                  />
                </div>
              )}
            </>
          )}

          <div className="toggle-row">
            <div>
              <div className="field-label">顯示 Live2D 角色</div>
              <div className="field-hint">關閉後改顯示靜態頭像，更省電</div>
            </div>
            <input
              type="checkbox"
              checked={settings.live2dEnabled}
              onChange={(e) => onUpdateSettings({ live2dEnabled: e.target.checked })}
            />
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="theme-select">
              介面色調
            </label>
            <select
              id="theme-select"
              className="select-input"
              value={settings.theme}
              onChange={(e) =>
                onUpdateSettings({ theme: e.target.value as PetSettings['theme'] })
              }
            >
              <option value="system">跟隨系統</option>
              <option value="light">暖日米白</option>
              <option value="dark">深夜檯燈</option>
            </select>
          </div>

          <div className="field-group">
            <span className="field-label">備份與還原（IndexedDB 本機儲存）</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="btn-secondary"
                onClick={onExportBackup}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Download size={14} /> 匯出備份 JSON
              </button>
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
            <span className="field-hint">匯出時會自動移除 API Key，安全換機不外洩。</span>
          </div>

          <div className="field-group">
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setShowPrompt((v) => !v)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span>檢視送給模型的極簡 Prompt</span>
              {showPrompt ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
            {showPrompt && (
              <pre className="prompt-preview">{buildPetSystemPrompt({ pet, memories })}</pre>
            )}
          </div>

          <div
            style={{
              display: 'flex',
              gap: 8,
              flexWrap: 'wrap',
              paddingTop: 8,
              borderTop: '1px solid var(--border-soft)',
            }}
          >
            <button type="button" className="btn-secondary" onClick={onClearChat}>
              清空聊天紀錄（保留熟度與記憶）
            </button>
            <button type="button" className="btn-danger" onClick={onResetAll}>
              從零重新認識
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
