import { BookOpen, Compass, Droplets, ImagePlus, Moon, Plus, Search, SendHorizontal, X } from 'lucide-react'
import { memo, type RefObject, useRef, useState } from 'react'
import { hapticLight } from '../../services/nativeBridge'
import type { ChatImage } from '../../types/pet'
import { compressImageFile } from '../../utils/image'

interface ChatComposerProps {
  composerRef: RefObject<HTMLDivElement | null>
  petName: string
  isReplying: boolean
  pendingImages: ChatImage[]
  onAddPendingImages: (images: ChatImage[]) => void
  onRemovePendingImage: (id: string) => void
  onSubmitMessage: (text: string, searchMode: boolean) => void
  onFocusChange: (focused: boolean) => void
  onQuickWater: () => void
  onQuickSleep: () => void
  onOpenOuting: () => void
  onOpenDiary: () => void
}

export const ChatComposer = memo(function ChatComposer({
  composerRef,
  petName,
  isReplying,
  pendingImages,
  onAddPendingImages,
  onRemovePendingImage,
  onSubmitMessage,
  onFocusChange,
  onQuickWater,
  onQuickSleep,
  onOpenOuting,
  onOpenDiary,
}: ChatComposerProps) {
  const [input, setInput] = useState('')
  const [searchMode, setSearchMode] = useState(false)
  const [quickDockOpen, setQuickDockOpen] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const handlePickFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const picked: ChatImage[] = []
    for (const file of Array.from(files).slice(0, 2)) {
      const compressed = await compressImageFile(file)
      if (compressed) picked.push(compressed)
    }
    if (picked.length > 0) onAddPendingImages(picked)
    if (fileRef.current) fileRef.current.value = ''
  }

  const submit = () => {
    const clean = input.trim()
    if ((!clean && pendingImages.length === 0) || isReplying) return
    void hapticLight()
    const currentSearch = searchMode
    setInput('')
    setSearchMode(false)
    setQuickDockOpen(false)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }
    onSubmitMessage(clean, currentSearch)
  }

  return (
    <>
      {/* Ergonomic Thumb-Zone Quick Action Dock */}
      {quickDockOpen && (
        <div className="quick-dock-bar" role="toolbar" aria-label="單手快捷功能">
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              onQuickWater()
              setQuickDockOpen(false)
            }}
          >
            <Droplets size={13} /> 喝水 +250ml
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onOpenOuting()
            }}
          >
            <Compass size={13} /> 外面看看
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onQuickSleep()
            }}
          >
            <Moon size={13} /> 晚安陪睡
          </button>
          <button
            type="button"
            className="quick-dock-pill"
            onClick={() => {
              setQuickDockOpen(false)
              onOpenDiary()
            }}
          >
            <BookOpen size={13} /> 小手帳
          </button>
        </div>
      )}

      {pendingImages.length > 0 && (
        <div className="pending-photo-strip">
          {pendingImages.map((img) => (
            <div key={img.id} className="pending-photo-item">
              <img src={img.previewUrl} alt="待傳送照片" />
              <button
                type="button"
                className="pending-photo-remove"
                onClick={() => onRemovePendingImage(img.id)}
                aria-label="移除照片"
              >
                <X size={11} />
              </button>
            </div>
          ))}
        </div>
      )}

      <div ref={composerRef} className="chat-composer">
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => void handlePickFiles(e.target.files)}
        />

        <button
          type="button"
          className={`composer-tool-btn ${quickDockOpen ? 'active rotate-plus' : ''}`}
          onClick={() => {
            void hapticLight()
            setQuickDockOpen((v) => !v)
          }}
          title="單手快捷（喝水／外出／陪睡／手帳）"
          aria-label="展開單手快捷功能"
          aria-expanded={quickDockOpen}
        >
          <Plus size={18} />
        </button>

        <button
          type="button"
          className="composer-tool-btn"
          onClick={() => fileRef.current?.click()}
          disabled={isReplying}
          title="傳照片給她看"
          aria-label="傳照片給她看"
        >
          <ImagePlus size={18} />
        </button>

        <button
          type="button"
          className={`composer-tool-btn ${searchMode ? 'active' : ''}`}
          onClick={() => {
            void hapticLight()
            setSearchMode((v) => !v)
          }}
          disabled={isReplying}
          title={searchMode ? '已開啟：這輪會先上網查證再聊' : '這輪請她幫忙上網查資料'}
          aria-label="切換上網查資料"
        >
          <Search size={17} />
        </button>

        <textarea
          ref={textareaRef}
          className="composer-input"
          rows={1}
          value={input}
          placeholder={
            searchMode ? `想請 ${petName} 順手查什麼？` : `跟 ${petName} 說句話…`
          }
          onFocus={() => {
            setQuickDockOpen(false)
            onFocusChange(true)
          }}
          onBlur={() => onFocusChange(false)}
          onChange={(e) => {
            setInput(e.target.value)
            e.target.style.height = 'auto'
            e.target.style.height = `${Math.min(110, e.target.scrollHeight)}px`
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
        <button
          type="button"
          className="send-btn"
          onClick={submit}
          disabled={isReplying || (input.trim().length === 0 && pendingImages.length === 0)}
          aria-label="傳送訊息"
        >
          <SendHorizontal size={18} />
        </button>
      </div>
    </>
  )
})
