import { GEMINI_MODELS, getActiveModelId } from '../../config/models'
import { type DailyUsageStore, getTimeUntilPacificReset } from '../../services/usageTracker'
import type { PetSettings } from '../../types/pet'

interface Props {
  settings: PetSettings
  usage: DailyUsageStore
  onReset: () => void
}

export function UsageQuotaCard({ settings, usage, onReset }: Props) {
  const activeModel = getActiveModelId(settings)
  const activeKey = `${settings.provider}:${activeModel}`
  const activeUsage = usage.models[activeKey]
  const activeMeta = GEMINI_MODELS.find((m) => m.id === activeModel)
  const rpdLimit = activeMeta?.freeRpd
  const rpdPct =
    rpdLimit && activeUsage ? Math.min(100, Math.round((activeUsage.requests / rpdLimit) * 100)) : 0

  return (
    <div className="quota-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="field-label">今日免費額度紀錄（{usage.pacificDate}）</span>
        <button
          type="button"
          className="memory-del-btn"
          style={{ fontSize: 11.5 }}
          onClick={onReset}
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
  )
}
