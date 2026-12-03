import { BookHeart, Settings } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { ChatRoom } from './components/ChatRoom'
import { NotebookDrawer } from './components/NotebookDrawer'
import { PetStage } from './components/PetStage'
import { SettingsModal } from './components/SettingsModal'
import { hasConfiguredKey, SNACKS } from './config/models'
import { generatePetReply } from './services/aiClient'
import { getBondStage, getSnackReaction, pickPetReaction } from './services/bondStages'
import { isDuplicateMemory, observeTurnInBackground } from './services/memoryObserver'
import { inferExpressionFromReply } from './services/replyParser'
import { clearPetStorage, createInitialPetState, loadPetState, savePetState } from './services/storage'
import type { ChatTurn, MemoryNote, PetAppState, PetSettings, SnackId } from './types/pet'
import { uid } from './utils/id'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms))
}

export default function App() {
  const [state, setState] = useState<PetAppState>(() => loadPetState())
  const [isReplying, setIsReplying] = useState(false)
  const [whisper, setWhisper] = useState('')
  const [toast, setToast] = useState('')
  const [notebookOpen, setNotebookOpen] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [compactMobile, setCompactMobile] = useState(false)

  const stateRef = useRef(state)
  const whisperTimerRef = useRef<number | null>(null)
  const toastTimerRef = useRef<number | null>(null)
  const petSeedRef = useRef(0)

  useEffect(() => {
    stateRef.current = state
    savePetState(state)
  }, [state])

  useEffect(() => {
    document.documentElement.dataset.theme = state.settings.theme
  }, [state.settings.theme])

  const showWhisper = useCallback((text: string) => {
    setWhisper(text)
    if (whisperTimerRef.current) window.clearTimeout(whisperTimerRef.current)
    whisperTimerRef.current = window.setTimeout(() => setWhisper(''), 4200)
  }, [])

  const showToast = useCallback((text: string) => {
    setToast(text)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3000)
  }, [])

  const applyBondGain = useCallback(
    (delta: number, extraPatch?: Partial<PetAppState['pet']>) => {
      if (delta <= 0 && !extraPatch) return
      setState((prev) => {
        const beforeStage = getBondStage(prev.pet.bond)
        const nextBond = Math.max(0, prev.pet.bond + delta)
        const afterStage = getBondStage(nextBond)
        if (afterStage.level > beforeStage.level) {
          showToast(`✨ ${prev.pet.name} 跟你更熟了：${afterStage.title}`)
        }
        return {
          ...prev,
          pet: {
            ...prev.pet,
            ...extraPatch,
            bond: nextBond,
            lastInteractionAt: Date.now(),
          },
        }
      })
    },
    [showToast]
  )

  const handlePetTap = useCallback(() => {
    const snap = stateRef.current
    const reaction = pickPetReaction(snap.pet.bond, petSeedRef.current++)
    showWhisper(reaction.text)
    applyBondGain(1, {
      totalPets: snap.pet.totalPets + 1,
      activeExpression: reaction.expression,
      pendingTouchHint: '對方剛剛輕輕摸了你的頭',
    })
  }, [applyBondGain, showWhisper])

  const handleGiveSnack = useCallback(
    (snackId: SnackId) => {
      const snap = stateRef.current
      const snack = SNACKS.find((s) => s.id === snackId)
      if (!snack) return
      const reaction = getSnackReaction(snap.pet.bond, snackId)
      showWhisper(reaction.text)
      applyBondGain(snack.bondGain, {
        totalSnacks: snap.pet.totalSnacks + 1,
        activeExpression: reaction.expression,
        pendingTouchHint: `對方剛剛拿了「${snack.label}」給你吃`,
      })
    },
    [applyBondGain, showWhisper]
  )

  const handleSend = useCallback(
    async (rawText: string) => {
      const text = rawText.trim()
      if (!text || isReplying) return

      const snap = stateRef.current
      const now = Date.now()
      const touchHint = snap.pet.pendingTouchHint

      const userTurn: ChatTurn = {
        id: uid('u'),
        role: 'user',
        bubbles: [text],
        createdAt: now,
        actionNote: touchHint ? touchHint.replace(/^對方/, '你') : undefined,
      }

      const assistantId = uid('a')
      const assistantPlaceholder: ChatTurn = {
        id: assistantId,
        role: 'assistant',
        bubbles: [],
        createdAt: now + 1,
        isPending: true,
      }

      const turnsForModel = [...snap.turns, userTurn]

      setState((prev) => ({
        ...prev,
        pet: {
          ...prev.pet,
          pendingTouchHint: null,
          lastInteractionAt: now,
        },
        turns: [...prev.turns, userTurn, assistantPlaceholder],
      }))
      setIsReplying(true)

      try {
        const bubbles = await generatePetReply({
          settings: snap.settings,
          pet: snap.pet,
          memories: snap.memories,
          turns: turnsForModel,
        })

        const fullReply = bubbles.join(' ')
        const expr = inferExpressionFromReply(fullReply, text)

        // Deliver bubbles sequentially like a real LINE chat
        for (let i = 0; i < bubbles.length; i++) {
          if (i > 0) {
            const delay = Math.min(950, Math.max(460, bubbles[i].length * 28))
            await sleep(delay)
          }
          const isLast = i === bubbles.length - 1
          const visibleBubbles = bubbles.slice(0, i + 1)

          setState((prev) => ({
            ...prev,
            pet: {
              ...prev.pet,
              activeExpression: expr,
              ...(isLast ? { totalChats: prev.pet.totalChats + 1, lastInteractionAt: Date.now() } : {}),
            },
            turns: prev.turns.map((t) =>
              t.id === assistantId
                ? {
                    ...t,
                    bubbles: visibleBubbles,
                    isPending: !isLast,
                    createdAt: Date.now(),
                  }
                : t
            ),
          }))
        }

        // Silent background observer: updates bond & memory notebook without polluting chat voice
        void observeTurnInBackground({
          settings: snap.settings,
          userText: text,
          petReply: fullReply,
          existingMemories: snap.memories,
          currentOwnerName: snap.pet.ownerName,
        }).then((obs) => {
          setState((prev) => {
            const beforeStage = getBondStage(prev.pet.bond)
            const nextBond = prev.pet.bond + obs.bondDelta
            const afterStage = getBondStage(nextBond)
            if (afterStage.level > beforeStage.level) {
              showToast(`✨ ${prev.pet.name} 跟你更熟了：${afterStage.title}`)
            }

            const addedMemories: MemoryNote[] = []
            for (const noteText of obs.newMemories) {
              if (!isDuplicateMemory(noteText, [...prev.memories, ...addedMemories])) {
                addedMemories.push({
                  id: uid('mem'),
                  text: noteText,
                  createdAt: Date.now(),
                  source: 'auto',
                })
              }
            }

            return {
              ...prev,
              pet: {
                ...prev.pet,
                bond: nextBond,
                ownerName: obs.detectedOwnerName || prev.pet.ownerName,
              },
              memories: addedMemories.length > 0 ? [...addedMemories, ...prev.memories] : prev.memories,
            }
          })
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : '好像斷線了，待會再試一次看看。'
        setState((prev) => ({
          ...prev,
          turns: prev.turns.map((t) =>
            t.id === assistantId
              ? {
                  ...t,
                  bubbles: [errMsg],
                  isPending: false,
                  isError: true,
                }
              : t
          ),
        }))
      } finally {
        setIsReplying(false)
      }
    },
    [isReplying, showToast]
  )

  const handleUpdateSettings = useCallback((patch: Partial<PetSettings>) => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, ...patch },
    }))
  }, [])

  const handleAddMemory = useCallback((text: string) => {
    setState((prev) => {
      if (isDuplicateMemory(text, prev.memories)) return prev
      return {
        ...prev,
        memories: [
          { id: uid('mem'), text, createdAt: Date.now(), source: 'manual' },
          ...prev.memories,
        ],
      }
    })
  }, [])

  const handleDeleteMemory = useCallback((id: string) => {
    setState((prev) => ({
      ...prev,
      memories: prev.memories.filter((m) => m.id !== id),
    }))
  }, [])

  const handleClearChat = useCallback(() => {
    setState((prev) => ({ ...prev, turns: [] }))
    setSettingsOpen(false)
    showToast('已清空聊天紀錄（保留熟度與小本本）')
  }, [showToast])

  const handleResetAll = useCallback(() => {
    clearPetStorage()
    const fresh = createInitialPetState()
    // Keep the user's API key so they don't have to re-paste it
    fresh.settings = { ...stateRef.current.settings }
    setState(fresh)
    setSettingsOpen(false)
    showToast('已回到初見那一天，重新認識吧')
  }, [showToast])

  const stage = getBondStage(state.pet.bond)
  const hasKey = hasConfiguredKey(state.settings)

  return (
    <div className="pet-shell">
      <header className="top-bar">
        <div className="brand-group">
          <img src="./models/ug/icon.png" alt={state.pet.name} className="brand-avatar" />
          <div className="brand-title-wrap">
            <h1 className="brand-title">{state.pet.name}</h1>
            <span className="brand-subtitle">{stage.title} · {stage.subtitle}</span>
          </div>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="icon-pill-btn"
            onClick={() => setNotebookOpen(true)}
            aria-label="開啟小本本與熟悉度"
          >
            <BookHeart size={15} />
            <span className="btn-label">小本本</span>
            {state.memories.length > 0 && (
              <span className="badge-count">{state.memories.length}</span>
            )}
          </button>

          <button
            type="button"
            className={`icon-pill-btn ${!hasKey ? 'attention' : ''}`}
            onClick={() => setSettingsOpen(true)}
            aria-label="開啟設定"
          >
            <Settings size={15} />
            <span className="btn-label">{hasKey ? '設定' : '接上 Gemini'}</span>
          </button>
        </div>
      </header>

      <main className="room-layout">
        <PetStage
          pet={state.pet}
          live2dEnabled={state.settings.live2dEnabled}
          whisper={whisper}
          compactMobile={compactMobile}
          onToggleCompactMobile={() => setCompactMobile((v) => !v)}
          onPetTap={handlePetTap}
          onGiveSnack={handleGiveSnack}
        />

        <ChatRoom
          pet={state.pet}
          turns={state.turns}
          isReplying={isReplying}
          hasApiKey={hasKey}
          onSend={(text) => void handleSend(text)}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </main>

      <NotebookDrawer
        open={notebookOpen}
        pet={state.pet}
        memories={state.memories}
        onClose={() => setNotebookOpen(false)}
        onUpdateOwnerName={(ownerName) =>
          setState((prev) => ({ ...prev, pet: { ...prev.pet, ownerName } }))
        }
        onUpdatePetName={(name) =>
          setState((prev) => ({ ...prev, pet: { ...prev.pet, name: name || 'Aibo' } }))
        }
        onSetBond={(bond) => {
          setState((prev) => ({ ...prev, pet: { ...prev.pet, bond } }))
          const nextStage = getBondStage(bond)
          showToast(`已切換到「Lv.${nextStage.level} ${nextStage.title}」體驗`)
        }}
        onAddMemory={handleAddMemory}
        onDeleteMemory={handleDeleteMemory}
      />

      <SettingsModal
        open={settingsOpen}
        settings={state.settings}
        pet={state.pet}
        memories={state.memories}
        onClose={() => setSettingsOpen(false)}
        onUpdateSettings={handleUpdateSettings}
        onClearChat={handleClearChat}
        onResetAll={handleResetAll}
      />

      {toast && (
        <div className="toast-bar" role="status">
          {toast}
        </div>
      )}
    </div>
  )
}
