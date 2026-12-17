import {
  LIFE_RHYTHM_META,
  SHIFT_DUTY_META,
} from '../../services/lifeRhythm'
import { isTtsSupported } from '../../services/ttsService'
import type { LifeRhythmMode, PetSettings, ShiftDutyState } from '../../types/pet'

interface Props {
  settings: PetSettings
  onUpdateSettings: (patch: Partial<PetSettings>) => void
}

/** Temperature + background memory + auto diary + life rhythm. */
export function BehaviorSection({ settings, onUpdateSettings }: Props) {
  const activeRhythm: LifeRhythmMode = settings.lifeRhythm ?? 'standard'
  const activeDuty: ShiftDutyState = settings.shiftDutyState ?? 'auto'

  return (
    <>
      <div className="field-group">
        <label className="field-label" htmlFor="life-rhythm-select">
          生活作息節律
        </label>
        <select
          id="life-rhythm-select"
          className="select-input"
          value={activeRhythm}
          onChange={(e) =>
            onUpdateSettings({ lifeRhythm: e.target.value as LifeRhythmMode })
          }
        >
          {(Object.keys(LIFE_RHYTHM_META) as LifeRhythmMode[]).map((mode) => (
            <option key={mode} value={mode}>
              {LIFE_RHYTHM_META[mode].label}
            </option>
          ))}
        </select>
        <div className="field-hint">{LIFE_RHYTHM_META[activeRhythm].description}</div>
      </div>

      {activeRhythm === 'shift_standby' && (
        <div className="field-group">
          <div className="field-label">目前值勤狀態</div>
          <div className="seg-tabs">
            {(['auto', 'on_duty', 'off_duty'] as ShiftDutyState[]).map((duty) => (
              <button
                key={duty}
                type="button"
                className={`seg-tab ${activeDuty === duty ? 'active' : ''}`}
                aria-pressed={activeDuty === duty}
                onClick={() => onUpdateSettings({ shiftDutyState: duty })}
              >
                {SHIFT_DUTY_META[duty]}
              </button>
            ))}
          </div>
        </div>
      )}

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
          <div className="field-label">自動從對話記住小事（本機 0 API）</div>
          <div className="field-hint">聊完後在背景整理小本本，不干擾主對話語氣也不耗額度</div>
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
    </>
  )
}

/** TTS toggles (only when the browser supports speech synthesis). */
export function VoiceSection({ settings, onUpdateSettings }: Props) {
  if (!isTtsSupported()) return null
  return (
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
  )
}

/** Live2D toggle + theme select + developer mode toggle. */
export function AppearanceSection({ settings, onUpdateSettings }: Props) {
  return (
    <>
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
          onChange={(e) => onUpdateSettings({ theme: e.target.value as PetSettings['theme'] })}
        >
          <option value="system">跟隨系統</option>
          <option value="light">暖日米白</option>
          <option value="dark">深夜檯燈</option>
        </select>
      </div>

      <div className="toggle-row">
        <div>
          <div className="field-label">開發者與實驗工具</div>
          <div className="field-hint">顯示系統提示詞、微調匯出、待精修標記與 8 維數值等進階工具</div>
        </div>
        <input
          type="checkbox"
          checked={Boolean(settings.developerMode)}
          onChange={(e) => onUpdateSettings({ developerMode: e.target.checked })}
        />
      </div>
    </>
  )
}
