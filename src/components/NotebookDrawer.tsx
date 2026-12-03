import { Plus, Trash2, X } from 'lucide-react'
import { useState } from 'react'
import { BOND_STAGES, getBondStage } from '../services/bondStages'
import type { MemoryNote, PetProfile } from '../types/pet'

interface NotebookDrawerProps {
  open: boolean
  pet: PetProfile
  memories: MemoryNote[]
  onClose: () => void
  onUpdateOwnerName: (name: string) => void
  onUpdatePetName: (name: string) => void
  onSetBond: (bond: number) => void
  onAddMemory: (text: string) => void
  onDeleteMemory: (id: string) => void
}

export function NotebookDrawer({
  open,
  pet,
  memories,
  onClose,
  onUpdateOwnerName,
  onUpdatePetName,
  onSetBond,
  onAddMemory,
  onDeleteMemory,
}: NotebookDrawerProps) {
  const [newNote, setNewNote] = useState('')
  if (!open) return null

  const currentStage = getBondStage(pet.bond)

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = newNote.trim()
    if (!clean) return
    onAddMemory(clean)
    setNewNote('')
  }

  return (
    <div className="overlay-backdrop drawer-mode" onClick={onClose}>
      <aside
        className="drawer-panel"
        onClick={(e) => e.stopPropagation()}
        aria-label="她記得的事與熟度"
      >
        <div className="panel-header">
          <h2 className="panel-title">小本本與熟悉度</h2>
          <button type="button" className="close-btn" onClick={onClose} aria-label="關閉">
            <X size={16} />
          </button>
        </div>

        <div className="panel-body">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div className="field-group">
              <label className="field-label" htmlFor="pet-name-input">
                寵物名字
              </label>
              <input
                id="pet-name-input"
                className="text-input"
                value={pet.name}
                onChange={(e) => onUpdatePetName(e.target.value)}
                placeholder="Aibo"
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="owner-name-input">
                她怎麼叫你
              </label>
              <input
                id="owner-name-input"
                className="text-input"
                value={pet.ownerName}
                onChange={(e) => onUpdateOwnerName(e.target.value)}
                placeholder="空白就叫你「你」"
              />
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">慢慢變熟的四個階段</span>
            <div className="stage-timeline">
              {BOND_STAGES.map((stage) => {
                const isCurrent = stage.id === currentStage.id
                const isLocked = pet.bond < stage.minBond
                return (
                  <div
                    key={stage.id}
                    className={`stage-step ${isCurrent ? 'current' : ''} ${isLocked ? 'locked' : ''}`}
                  >
                    <div>
                      <div style={{ fontWeight: 600 }}>
                        Lv.{stage.level} {stage.title}
                      </div>
                      <div className="field-hint">{stage.subtitle}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-secondary"
                      style={{ padding: '4px 9px', fontSize: 11.5 }}
                      onClick={() => onSetBond(stage.minBond)}
                    >
                      {isCurrent ? '目前' : '切換體驗'}
                    </button>
                  </div>
                )
              })}
            </div>
            <span className="field-hint">
              平常會隨聊天、摸頭與小點心慢慢累積；點「切換體驗」可直接測試不同階段的說話口氣。
            </span>
          </div>

          <div className="field-group">
            <span className="field-label">她記得關於你的事（{memories.length}）</span>
            <form onSubmit={handleAdd} style={{ display: 'flex', gap: 6 }}>
              <input
                className="text-input"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                placeholder="手動記一條，例如：喜歡喝無糖拿鐵"
              />
              <button type="submit" className="btn-primary" style={{ padding: '0 12px' }} aria-label="新增記憶">
                <Plus size={16} />
              </button>
            </form>

            {memories.length === 0 ? (
              <p className="field-hint" style={{ margin: '6px 0 0' }}>
                目前還是空的。多跟她隨口聊聊你的近況或喜好，她會在背景悄悄記下來。
              </p>
            ) : (
              <div className="memory-list">
                {memories.map((m) => (
                  <div key={m.id} className="memory-item">
                    <span>{m.text}</span>
                    <button
                      type="button"
                      className="memory-del-btn"
                      onClick={() => onDeleteMemory(m.id)}
                      aria-label="刪除這條記憶"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  )
}
