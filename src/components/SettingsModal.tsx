import { Bell, ChevronDown, ChevronUp, Download, RefreshCw, Smartphone, Upload, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { GEMINI_MODELS, getActiveModelId } from '../config/models'
import { testApiConnection } from '../services/aiClient'
import {
  getNativeBackgroundStatus,
  type NativeBackgroundStatus,
  type OverlayMode,
  type OverlaySize,
  requestOverlayAccess,
  setNativeBackgroundAi,
  startPetOverlay,
  stopPetOverlay,
  triggerTestBackgroundAiPush,
  updatePetOverlayPrefs,
} from '../services/backgroundBridge'
import {
  cancelDailyPetNotifications,
  isNativeAndroid,
  scheduleDailyPetNotifications,
  sendTestPetNotification,
} from '../services/nativeBridge'
import { buildPetSystemPrompt } from '../services/promptBuilder'
import { isTtsSupported } from '../services/ttsService'
import {
  type AppUpdateInfo,
  checkNativeAppUpdate,
  downloadNativeAppUpdate,
} from '../services/updaterBridge'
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
  const [nativeStatus, setNativeStatus] = useState<NativeBackgroundStatus | null>(null)
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null)
  const [checkingUpdate, setCheckingUpdate] = useState(false)
  const [downloadPct, setDownloadPct] = useState<number | null>(null)
  const importRef = useRef<HTMLInputElement>(null)
  const isNative = isNativeAndroid()

  useEffect(() => {
    return subscribeDailyUsage(() => setUsage(loadDailyUsage()))
  }, [])

  useEffect(() => {
    if (!open || !isNative) return
    void getNativeBackgroundStatus().then(setNativeStatus)
  }, [open, isNative])

  if (!open) return null

  const activeModel = getActiveModelId(settings)
  const activeKey = `${settings.provider}:${activeModel}`
  const activeUsage = usage.models[activeKey]
  const activeMeta = GEMINI_MODELS.find((m) => m.id === activeModel)
  const rpdLimit = activeMeta?.freeRpd
  const rpdPct =
    rpdLimit && activeUsage ? Math.min(100, Math.round((activeUsage.requests / rpdLimit) * 100)) : 0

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

  const handleToggleDailyNotif = async (enabled: boolean) => {
    onUpdateSettings({ notificationsEnabled: enabled })
    if (!isNative) return
    if (enabled) {
      const res = await scheduleDailyPetNotifications(pet.name, pet.bond)
      onToast(res.message)
    } else {
      await cancelDailyPetNotifications()
      onToast('已暫停每日定時通知')
    }
  }

  const handleTestNotif = async () => {
    const res = await sendTestPetNotification(pet.name, pet.bond)
    onToast(res.message)
  }

  const handleToggleOverlay = async () => {
    try {
      if (nativeStatus?.overlayRunning) {
        await stopPetOverlay()
        onToast('已收起桌面懸浮小寵物')
      } else {
        if (!nativeStatus?.canDrawOverlay) {
          const perm = await requestOverlayAccess()
          if (!perm.granted) {
            onToast('請在系統設定開啟「顯示在其他應用程式上層」後再點一次')
            return
          }
        }
        await startPetOverlay()
        onToast(`✨ ${pet.name} 已爬到你的手機桌面上了`)
      }
      setNativeStatus(await getNativeBackgroundStatus())
    } catch (err) {
      onToast(err instanceof Error ? err.message : '操作懸浮寵物失敗')
    }
  }

  const handleOverlayPref = async (patch: {
    overlayMode?: OverlayMode
    overlaySize?: OverlaySize
    overlayAlpha?: number
  }) => {
    await updatePetOverlayPrefs(patch)
    setNativeStatus(await getNativeBackgroundStatus())
  }

  const handleToggleBgAi = async (enabled: boolean) => {
    await setNativeBackgroundAi(enabled)
    setNativeStatus(await getNativeBackgroundStatus())
    onToast(enabled ? '已開啟背景 AI 溫柔探班通知' : '已關閉背景 AI 探班')
  }

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true)
    try {
      const info = await checkNativeAppUpdate()
      setUpdateInfo(info)
      if (info) {
        onToast(
          info.hasUpdate
            ? `發現新版本 v${info.latestVersionName}！`
            : `目前已經是最新版 (v${info.currentVersionName})`
        )
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '檢查更新失敗')
    } finally {
      setCheckingUpdate(false)
    }
  }

  const handleDownloadUpdate = async () => {
    if (!updateInfo) return
    setDownloadPct(0)
    try {
      const res = await downloadNativeAppUpdate(updateInfo.apkUrl, updateInfo.sha256, (pct) => {
        setDownloadPct(pct)
      })
      if (res.needsInstallPermission) {
        onToast('請允許安裝未知來源應用程式後再點一次更新')
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : '下載更新失敗')
    } finally {
      setDownloadPct(null)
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
          <div className="quota-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Smartphone size={15} style={{ color: 'var(--accent)' }} />
              <span className="field-label">
                Android 原生陪伴（懸浮寵物・通知・更新）
              </span>
            </div>

            {isNative ? (
              <>
                <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
                  <div>
                    <div className="field-label">桌面懸浮小寵物</div>
                    <div className="field-hint">
                      {nativeStatus?.overlayRunning ? '正在桌面上陪著你' : '讓她爬到手機桌面邊緣陪你滑手機'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className={nativeStatus?.overlayRunning ? 'btn-secondary' : 'btn-primary'}
                    style={{ padding: '6px 12px', fontSize: 12.5 }}
                    onClick={() => void handleToggleOverlay()}
                  >
                    {nativeStatus?.overlayRunning ? '收起來' : '開啟'}
                  </button>
                </div>

                {nativeStatus?.overlayRunning && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="chip-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                      <button
                        type="button"
                        className={`chip-opt ${nativeStatus.overlayMode === 'live2d' ? 'selected' : ''}`}
                        onClick={() => void handleOverlayPref({ overlayMode: 'live2d' })}
                      >
                        Live2D 動態
                      </button>
                      <button
                        type="button"
                        className={`chip-opt ${nativeStatus.overlayMode === 'orb' ? 'selected' : ''}`}
                        onClick={() => void handleOverlayPref({ overlayMode: 'orb' })}
                      >
                        省電圓球
                      </button>
                    </div>
                    <div className="chip-grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                      {(['small', 'medium', 'large'] as const).map((sz) => (
                        <button
                          key={sz}
                          type="button"
                          className={`chip-opt ${nativeStatus.overlaySize === sz ? 'selected' : ''}`}
                          onClick={() => void handleOverlayPref({ overlaySize: sz })}
                        >
                          {sz === 'small' ? '小隻' : sz === 'medium' ? '適中' : '大隻'}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
                  <div>
                    <div className="field-label">每日溫柔定時通知</div>
                    <div className="field-hint">12:15 / 21:00 / 23:30 依目前熟度傳短訊</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.notificationsEnabled}
                    onChange={(e) => void handleToggleDailyNotif(e.target.checked)}
                  />
                </div>

                <div className="toggle-row" style={{ background: 'var(--bg-card)' }}>
                  <div>
                    <div className="field-label">背景 AI 主動探班通知</div>
                    <div className="field-hint">結合睡眠與天氣由 AI 寫一句短關心（同步彈懸浮泡泡）</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={Boolean(nativeStatus?.bgAiEnabled)}
                    onChange={(e) => void handleToggleBgAi(e.target.checked)}
                  />
                </div>

                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}
                    onClick={() => void handleTestNotif()}
                  >
                    <Bell size={13} /> 5 秒測試通知
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ fontSize: 12.5 }}
                    onClick={() =>
                      void triggerTestBackgroundAiPush().then(() =>
                        onToast('已預約 3 秒後發送 AI 探班通知')
                      )
                    }
                  >
                    測試 AI 探班
                  </button>
                  <button
                    type="button"
                    className="btn-secondary"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12.5 }}
                    onClick={() => void handleCheckUpdate()}
                    disabled={checkingUpdate}
                  >
                    <RefreshCw size={13} /> {checkingUpdate ? '檢查中…' : '檢查新版 APK'}
                  </button>
                </div>

                {updateInfo?.hasUpdate && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => void handleDownloadUpdate()}
                    disabled={downloadPct !== null}
                  >
                    {downloadPct !== null
                      ? `下載更新中 ${downloadPct >= 0 ? `${downloadPct}%` : '…'}`
                      : `立即更新至 v${updateInfo.latestVersionName}`}
                  </button>
                )}
              </>
            ) : (
              <span className="field-hint">
                目前為網頁版；安裝從 GitHub Releases 下載的 Android APK 後，即可啟用桌面懸浮小寵物、系統定時通知、背景 AI 探班、原生中文語音與 Health Connect 睡眠同步。
              </span>
            )}
          </div>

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

          <div className="toggle-row">
            <div>
              <div className="field-label">每天自動寫角落小手帳</div>
              <div className="field-hint">睡前或隔天悄悄寫 1 篇今日心情（靜默亮未讀點，不吵人）</div>
            </div>
            <input
              type="checkbox"
              checked={settings.autoDiaryEnabled}
              onChange={(e) => onUpdateSettings({ autoDiaryEnabled: e.target.checked })}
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
              {onExportTraining && (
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
            <span className="field-hint">匯出時會自動移除 API Key，安全換機不外洩。微調資料依 ★滿意／🛠待精修 標記，可搭配 Unsloth QLoRA 使用。</span>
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
