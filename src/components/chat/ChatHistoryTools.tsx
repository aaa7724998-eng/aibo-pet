import { Archive, Search, X } from 'lucide-react'
import { memo, useState } from 'react'
import type { ChatArchiveDigest } from '../../types/pet'

export type ChatFilterKind = 'all' | 'liked' | 'photos' | 'proactive'

interface ChatHistoryToolsProps {
  open: boolean
  query: string
  onChangeQuery: (q: string) => void
  filter: ChatFilterKind
  onChangeFilter: (f: ChatFilterKind) => void
  totalTurns: number
  archives: ChatArchiveDigest[]
  onArchiveOldTurns?: () => void
  onClose: () => void
}

const FILTER_OPTIONS: Array<{ id: ChatFilterKind; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'liked', label: '★ 收藏' },
  { id: 'photos', label: '📷 照片' },
  { id: 'proactive', label: '✨ 她主動說' },
]

export const ChatHistoryTools = memo(function ChatHistoryTools({
  open,
  query,
  onChangeQuery,
  filter,
  onChangeFilter,
  totalTurns,
  archives,
  onArchiveOldTurns,
  onClose,
}: ChatHistoryToolsProps) {
  const [showArchives, setShowArchives] = useState(false)
  if (!open) return null

  const canArchive = Boolean(onArchiveOldTurns && totalTurns >= 25)

  return (
    <div className="chat-tools-drawer" role="region" aria-label="搜尋與整理聊天紀錄">
      <div className="chat-tools-search-row">
        <Search size={14} style={{ color: 'var(--ink-muted)', flexShrink: 0 }} />
        <input
          type="search"
          className="chat-tools-input"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          placeholder={`搜尋全部 ${totalTurns} 則對話…`}
          aria-label="搜尋聊天紀錄"
        />
        {(query || filter !== 'all') && (
          <button
            type="button"
            className="chat-tools-clear"
            onClick={() => {
              onChangeQuery('')
              onChangeFilter('all')
            }}
          >
            清除
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          style={{ width: 28, height: 28 }}
          onClick={onClose}
          aria-label="關閉搜尋整理列"
        >
          <X size={14} />
        </button>
      </div>

      <div className="chat-tools-filter-row">
        <div className="chat-tools-pills">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              className={`chat-filter-pill ${filter === opt.id ? 'active' : ''}`}
              onClick={() => onChangeFilter(opt.id)}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          {archives.length > 0 && (
            <button
              type="button"
              className="chat-filter-pill"
              onClick={() => setShowArchives((v) => !v)}
            >
              📦 封存摘要 ({archives.length})
            </button>
          )}
          {canArchive && (
            <button
              type="button"
              className="chat-archive-btn"
              onClick={onArchiveOldTurns}
              title="把較舊的對話壓縮為摘要存起來，保留最近 20 則與 ★ 收藏"
            >
              <Archive size={12} /> 整理舊對話
            </button>
          )}
        </div>
      </div>

      {showArchives && archives.length > 0 && (
        <div className="chat-archive-list">
          {archives.map((a) => (
            <div key={a.id} className="chat-archive-item">
              <div className="chat-archive-summary">{a.summary}</div>
              {a.firstUserQuote && (
                <div className="chat-archive-quote">💬 第一句：{a.firstUserQuote}</div>
              )}
              {a.starredQuotes.length > 0 && (
                <div className="chat-archive-quote">★ {a.starredQuotes[0]}</div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
})
