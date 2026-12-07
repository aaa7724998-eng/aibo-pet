import { Download } from 'lucide-react'
import type { PostcardItem } from '../../types/pet'

interface ArrivalPostcardLightboxProps {
  postcard: PostcardItem
  petName: string
  onMarkRead: () => void
  onDismiss: () => void
  onSave: (card: PostcardItem) => Promise<unknown> | void
}

export function ArrivalPostcardLightbox({
  postcard,
  petName,
  onMarkRead,
  onDismiss,
  onSave,
}: ArrivalPostcardLightboxProps) {
  const close = () => {
    onMarkRead()
    onDismiss()
  }
  return (
    <div className="postcard-lightbox" onClick={close}>
      <div className="postcard-lightbox-card" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            fontSize: 15,
            fontWeight: 700,
            textAlign: 'center',
            marginBottom: 8,
          }}
        >
          {postcard.kind === 'photo_outing'
            ? `📷 跟 ${petName} 一起看到了「${postcard.placeLabel}」`
            : `🎒 ${petName} 從「${postcard.placeLabel}」回來囉！`}
        </div>
        {postcard.imageDataUrl && (
          <img
            src={postcard.imageDataUrl}
            alt={postcard.placeLabel}
            className="postcard-lightbox-img"
          />
        )}
        {postcard.souvenir && (
          <div className="postcard-souvenir-banner">
            🎁 路邊帶回紀念品：{postcard.souvenir.emoji} {postcard.souvenir.name}
          </div>
        )}
        <div className="postcard-lightbox-actions">
          <button
            type="button"
            className="btn-primary"
            style={{
              flex: 1,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
            }}
            onClick={() => void onSave(postcard)}
          >
            <Download size={14} /> 儲存／分享
          </button>
          {typeof postcard.destLat === 'number' && typeof postcard.destLon === 'number' && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${postcard.destLat},${postcard.destLon}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary"
              style={{
                textDecoration: 'none',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
              }}
            >
              🗺️ 地圖
            </a>
          )}
          <button type="button" className="btn-secondary" onClick={close}>
            收進相簿
          </button>
        </div>
      </div>
    </div>
  )
}
