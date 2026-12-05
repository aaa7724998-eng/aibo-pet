import { Download, Trash2 } from 'lucide-react'
import type { PostcardItem } from '../../types/pet'

interface PostcardLightboxProps {
  card: PostcardItem
  onCloseLightbox: () => void
  onSavePostcard: (card: PostcardItem) => void
  onDeletePostcard: (id: string) => void
}

export function PostcardLightbox({
  card: lightboxCard,
  onCloseLightbox,
  onSavePostcard,
  onDeletePostcard,
}: PostcardLightboxProps) {
  return (
    <div
      className="postcard-lightbox"
      onClick={(e) => {
        e.stopPropagation()
        onCloseLightbox()
      }}
    >
      <div className="postcard-lightbox-card" onClick={(e) => e.stopPropagation()}>
        {lightboxCard.imageDataUrl && (
          <img
            src={lightboxCard.imageDataUrl}
            alt={lightboxCard.placeLabel}
            className="postcard-lightbox-img"
          />
        )}
        {lightboxCard.souvenir && (
          <div className="postcard-souvenir-banner">
            🎁 帶回紀念品：{lightboxCard.souvenir.emoji} {lightboxCard.souvenir.name}
          </div>
        )}
        <div className="postcard-lightbox-actions">
          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
            onClick={() => onSavePostcard(lightboxCard)}
          >
            <Download size={14} /> 儲存／分享
          </button>
          {typeof lightboxCard.destLat === 'number' && typeof lightboxCard.destLon === 'number' && (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${lightboxCard.destLat},${lightboxCard.destLon}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary"
              style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            >
              🗺️ 地圖
            </a>
          )}
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              onDeletePostcard(lightboxCard.id)
              onCloseLightbox()
            }}
            aria-label="刪除明信片"
          >
            <Trash2 size={14} />
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onCloseLightbox()}
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  )
}
