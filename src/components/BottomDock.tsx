import { BookHeart, Home, MessageCircle, Settings, Sparkles } from 'lucide-react'
import { memo } from 'react'
import { hapticLight } from '../services/nativeBridge'

export type MainAppTab = 'home' | 'chat' | 'life' | 'journal'

interface BottomDockProps {
  activeTab: MainAppTab
  petName: string
  unreadJournalCount: number
  hasActiveActivity: boolean
  onSelectTab: (tab: MainAppTab) => void
  onOpenSettings: () => void
}

const TABS: Array<{ id: MainAppTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: '小窩', icon: Home },
  { id: 'chat', label: '聊天', icon: MessageCircle },
  { id: 'life', label: '生活', icon: Sparkles },
  { id: 'journal', label: '收藏', icon: BookHeart },
]

export const BottomDock = memo(function BottomDock({
  activeTab,
  petName,
  unreadJournalCount,
  hasActiveActivity,
  onSelectTab,
  onOpenSettings,
}: BottomDockProps) {
  const activeIdx = Math.max(0, TABS.findIndex((t) => t.id === activeTab))

  return (
    <nav className="app-dock" aria-label="主要導覽">
      {/* Desktop rail brand avatar */}
      <button
        type="button"
        className="dock-brand-btn"
        onClick={() => {
          void hapticLight()
          onSelectTab('home')
        }}
        title={petName}
        aria-label={`回到 ${petName} 的小窩`}
      >
        <img src="./models/ug/icon.png" alt={petName} className="dock-brand-avatar" />
      </button>

      <div className="dock-track" role="tablist" aria-label="功能分頁">
        <div
          className="dock-active-pill"
          style={{ '--dock-index': activeIdx } as React.CSSProperties}
          aria-hidden="true"
        />
        {TABS.map((t) => {
          const Icon = t.icon
          const isActive = t.id === activeTab
          const showDot =
            (t.id === 'journal' && unreadJournalCount > 0) ||
            (t.id === 'life' && hasActiveActivity)
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={`dock-tab-btn ${isActive ? 'active' : ''}`}
              onClick={() => {
                if (t.id !== activeTab) void hapticLight()
                onSelectTab(t.id)
              }}
            >
              <span className="dock-icon-wrap">
                <Icon size={20} strokeWidth={isActive ? 2.3 : 1.9} />
                {showDot && (
                  <span
                    className={`dock-dot ${t.id === 'life' ? 'live' : ''}`}
                    aria-hidden="true"
                  />
                )}
              </span>
              <span className="dock-tab-label">{t.label}</span>
            </button>
          )
        })}
      </div>

      {/* Desktop rail bottom settings shortcut */}
      <button
        type="button"
        className="dock-desktop-settings"
        onClick={() => {
          void hapticLight()
          onOpenSettings()
        }}
        title="設定"
        aria-label="開啟設定"
      >
        <Settings size={17} />
      </button>
    </nav>
  )
})
