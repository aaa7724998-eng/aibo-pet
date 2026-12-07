import { OUTING_SPOTS } from '../../services/outingService'
import type { PostcardItem, SouvenirItem } from '../../types/pet'

export interface AlbumTabProps {
  postcards: PostcardItem[]
  souvenirs: SouvenirItem[]
  onClose: () => void
  onOpenOuting: () => void
  onSelectCard: (card: PostcardItem) => void
}

export function AlbumTab({ postcards, souvenirs, onClose, onOpenOuting, onSelectCard }: AlbumTabProps) {
  return (
    <div className="care-section">
      <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 14.5, fontWeight: 700 }}>
            🎁 路邊小紀念品櫃（{souvenirs.length}/{OUTING_SPOTS.length}）
          </span>
          <button
            type="button"
            className="btn-secondary"
            style={{ fontSize: 12, padding: '4px 10px' }}
            onClick={() => {
              onClose()
              onOpenOuting()
            }}
          >
            🎒 去外面看看
          </button>
        </div>
        {souvenirs.length === 0 ? (
          <p className="field-hint" style={{ marginTop: 8 }}>
            還沒收集到紀念品喔！幫她裝小背包出去散步，她會從路邊撿可愛小東西帶回來。
          </p>
        ) : (
          <div className="souvenir-shelf">
            {souvenirs.map((item) => (
              <div key={item.id} className="souvenir-pill" title={`來自：${item.spotName}`}>
                <span className="souvenir-emoji">{item.emoji}</span>
                <span>{item.name}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="field-label" style={{ marginTop: 4 }}>
        🖼️ 拍立得與風景明信片（{postcards.length}）
      </div>
      {postcards.length === 0 ? (
        <p className="field-hint" style={{ textAlign: 'center', marginTop: 8 }}>
          相簿還是空的；點「去外面看看」拍一張天空給她，或讓她背小背包去散步吧！
        </p>
      ) : (
        <div className="postcard-grid">
          {postcards.map((card) => (
            <article
              key={card.id}
              className="postcard-thumb"
              onClick={() => onSelectCard(card)}
            >
              {card.imageDataUrl && (
                <img
                  src={card.imageDataUrl}
                  alt={card.placeLabel}
                  className="postcard-thumb-img"
                  loading="lazy"
                  decoding="async"
                />
              )}
              <div className="postcard-thumb-meta">
                <span className="postcard-thumb-place">
                  {card.kind === 'photo_outing' ? '📷' : '🎒'} {card.placeLabel}
                </span>
                <span className="postcard-thumb-cap">{card.caption}</span>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  )
}
