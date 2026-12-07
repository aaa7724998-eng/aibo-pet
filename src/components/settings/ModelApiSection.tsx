import { GEMINI_MODELS } from '../../config/models'
import type { PetSettings } from '../../types/pet'

interface Props {
  settings: PetSettings
  testing: boolean
  testResult: string
  onUpdateSettings: (patch: Partial<PetSettings>) => void
  onTest: () => void
}

export function ModelApiSection({ settings, testing, testResult, onUpdateSettings, onTest }: Props) {
  return (
    <>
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
              免費申請，金鑰只保存在本機。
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
                  onClick={() => onUpdateSettings({ geminiModel: m.id, geminiCustomModel: '' })}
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
        <button type="button" className="btn-primary" onClick={onTest} disabled={testing}>
          {testing ? '測試中…' : '測試連線'}
        </button>
        {testResult && <span className="field-hint">{testResult}</span>}
      </div>
    </>
  )
}
