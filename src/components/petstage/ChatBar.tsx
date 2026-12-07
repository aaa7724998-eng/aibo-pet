import { MessageCircle, Sparkles } from 'lucide-react'
import { hapticLight } from '../../services/nativeBridge'

interface ChatBarProps {
  petName: string
  lastChatSnippet?: string
  onOpenChat: () => void
}

/** Floating glass quick-chat bar right above the bottom dock. */
export function ChatBar({ petName, lastChatSnippet, onOpenChat }: ChatBarProps) {
  return (
    <div className="room-bottom-chat-bar">
      <button
        type="button"
        className="room-chat-launcher"
        onClick={() => {
          void hapticLight()
          onOpenChat()
        }}
      >
        <span className="room-chat-launcher-icon">
          <MessageCircle size={17} />
        </span>
        <span className="room-chat-launcher-text">
          {lastChatSnippet
            ? `「${lastChatSnippet.slice(0, 26)}${lastChatSnippet.length > 26 ? '…' : ''}」`
            : `跟 ${petName} 聊兩句…`}
        </span>
        <span className="room-chat-launcher-cta">
          <Sparkles size={13} /> 聊天
        </span>
      </button>
    </div>
  )
}
