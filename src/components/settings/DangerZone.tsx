interface Props {
  onClearChat: () => void
  onResetAll: () => void
}

export function DangerZone({ onClearChat, onResetAll }: Props) {
  return (
    <div
      style={{
        display: 'flex',
        gap: 8,
        flexWrap: 'wrap',
        paddingTop: 8,
        borderTop: '1px solid var(--border-soft)',
      }}
    >
      <button type="button" className="btn-secondary" onClick={onClearChat}>
        清空聊天紀錄（保留小本本與記憶）
      </button>
      <button type="button" className="btn-danger" onClick={onResetAll}>
        從零重新認識
      </button>
    </div>
  )
}
