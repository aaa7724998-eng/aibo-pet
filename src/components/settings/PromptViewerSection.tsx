import { ChevronDown, ChevronUp } from 'lucide-react'
import { buildPetSystemPrompt } from '../../services/promptBuilder'
import type { MemoryNote, PetProfile } from '../../types/pet'

interface Props {
  show: boolean
  onToggle: () => void
  pet: PetProfile
  memories: MemoryNote[]
}

export function PromptViewerSection({ show, onToggle, pet, memories }: Props) {
  return (
    <div className="field-group">
      <button
        type="button"
        className="btn-secondary"
        onClick={onToggle}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <span>檢視送給模型的極簡 Prompt</span>
        {show ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
      </button>
      {show && <pre className="prompt-preview">{buildPetSystemPrompt({ pet, memories })}</pre>}
    </div>
  )
}
