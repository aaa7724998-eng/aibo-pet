import { ChevronDown, ChevronUp, X } from 'lucide-react'
import { useState } from 'react'
import { GEMINI_MODELS } from '../config/models'
import { testApiConnection } from '../services/aiClient'
import { buildPetSystemPrompt } from '../services/promptBuilder'
import type { MemoryNote, PetProfile, PetSettings } from '../types/pet'

interface SettingsModalProps {
  open: boolean
  settings: PetSettings
  pet: PetProfile
  memories: MemoryNote[]
  onClose: () => void
  onUpdateSettings: (patch: Partial<PetSettings>) => void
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
  onClearChat,
  onResetAll,
}: SettingsModalProps) {
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState('')
  const [showPrompt, setShowPrompt] = useState(false)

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
                  免費申請，金鑰只會保存在你的瀏覽器本機。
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
              <div className="field-label">背景靜默記住小事</div>
              <div className="field-hint">聊完後在背景悄悄更新小本本，不干擾主對話語氣</div>
            </div>
            <input
              type="checkbox"
              checked={settings.backgroundMemory}
              onChange={(e) => onUpdateSettings({ backgroundMemory: e.target.checked })}
            />
          </div>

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
