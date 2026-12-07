import { Check, Plus, Trash2 } from 'lucide-react'
import type { PetProfile, WishItem } from '../../types/pet'

export interface WishlistTabProps {
  pet: PetProfile
  wishlist: WishItem[]
  wishText: string
  setWishText: (v: string) => void
  wishOwner: 'aibo' | 'user'
  setWishOwner: (v: 'aibo' | 'user') => void
  onAddWish: (text: string, owner: 'aibo' | 'user') => void
  onToggleWishDone: (id: string) => void
  onDeleteWish: (id: string) => void
}

export function WishlistTab({
  pet,
  wishlist,
  wishText,
  setWishText,
  wishOwner,
  setWishOwner,
  onAddWish,
  onToggleWishDone,
  onDeleteWish,
}: WishlistTabProps) {
  const doneWishCount = wishlist.filter((w) => w.done).length

  const handleAddWishSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = wishText.trim()
    if (!clean) return
    onAddWish(clean, wishOwner)
    setWishText('')
  }

  return (
    <div className="care-section">
      <div className="pomo-clock-card" style={{ textAlign: 'left' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontSize: 15, fontWeight: 700 }}>🌠 {pet.name} 的願望瓶</span>
          <span className="field-hint">
            已實現 {doneWishCount}/{wishlist.length}
          </span>
        </div>
        <div className="field-hint" style={{ marginTop: 4 }}>
          把她想做的可愛小事，或你想一起達成的生活心願裝進玻璃瓶裡；實現打勾後，她今晚寫小手帳時可能會悄悄提起喔！
        </div>

        <div className="seg-tabs" style={{ marginTop: 10 }}>
          <button
            type="button"
            className={`seg-tab ${wishOwner === 'aibo' ? 'active' : ''}`}
            onClick={() => setWishOwner('aibo')}
          >
            🐾 {pet.name} 的心願
          </button>
          <button
            type="button"
            className={`seg-tab ${wishOwner === 'user' ? 'active' : ''}`}
            onClick={() => setWishOwner('user')}
          >
            🎯 我的小目標
          </button>
        </div>

        <form className="memory-add-row" onSubmit={handleAddWishSubmit} style={{ marginTop: 8 }}>
          <input
            className="text-input"
            value={wishText}
            onChange={(e) => setWishText(e.target.value)}
            placeholder={
              wishOwner === 'aibo'
                ? '例：想去看一次夜景、想聽你推薦一首歌'
                : '例：這週連續早睡三天、週末去散步'
            }
            maxLength={50}
          />
          <button type="submit" className="btn-primary" aria-label="加入願望">
            <Plus size={15} />
          </button>
        </form>
      </div>

      {wishlist.length === 0 ? (
        <p className="field-hint" style={{ textAlign: 'center' }}>
          願望瓶目前空空的，放進第一個小願望吧！
        </p>
      ) : (
        <div className="memory-list">
          {wishlist.map((w) => (
            <div key={w.id} className={`memory-item wish-item ${w.done ? 'done' : ''}`}>
              <button
                type="button"
                className={`wish-check-btn ${w.done ? 'checked' : ''}`}
                onClick={() => onToggleWishDone(w.id)}
                aria-label={w.done ? '取消完成' : '標記實現'}
              >
                {w.done && <Check size={12} />}
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="wish-text">{w.text}</div>
                <div className="field-hint" style={{ fontSize: 11 }}>
                  {w.owner === 'aibo' ? `🐾 ${pet.name} 的願望` : '🎯 我的目標'}
                  {w.done ? ' · ✨ 已實現' : ''}
                </div>
              </div>
              <button
                type="button"
                className="memory-del-btn"
                onClick={() => onDeleteWish(w.id)}
                aria-label="刪除願望"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
