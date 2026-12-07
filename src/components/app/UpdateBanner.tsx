import { X } from 'lucide-react'
import type { useAppUpdater } from '../../hooks/useAppUpdater'

type Updater = ReturnType<typeof useAppUpdater>

interface UpdateBannerProps {
  updater: Updater
  showToast: (msg: string) => void
}

export function UpdateBanner({ updater, showToast }: UpdateBannerProps) {
  if (!updater.updateInfo || updater.dismissed) return null
  return (
    <div className="update-banner" role="status">
      <span className="update-banner-text">
        ✨ 發現新版 Aibo {updater.updateInfo.latestVersionName}
      </span>
      <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        <button
          type="button"
          className="btn-primary update-banner-btn"
          disabled={updater.downloading}
          onClick={() => {
            void updater.startUpdate().then((msg) => {
              if (msg) showToast(msg)
            })
          }}
        >
          {updater.downloading ? `下載中 ${updater.downloadPct}%` : '立即更新'}
        </button>
        {!updater.downloading && (
          <button
            type="button"
            className="close-btn"
            style={{ width: 24, height: 24 }}
            onClick={updater.dismiss}
            aria-label="稍後提醒"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  )
}
