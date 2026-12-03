import { DEFAULT_SETTINGS } from '../config/models'
import type { PetAppState } from '../types/pet'

const STORAGE_KEY = 'aibo_pet_state_v1'
const CURRENT_VERSION = 1

export function createInitialPetState(now = Date.now()): PetAppState {
  return {
    version: CURRENT_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    pet: {
      name: 'Aibo',
      ownerName: '',
      bond: 0,
      firstMetAt: now,
      lastInteractionAt: now,
      totalChats: 0,
      totalPets: 0,
      totalSnacks: 0,
      pendingTouchHint: null,
      activeExpression: 'default',
    },
    memories: [],
    turns: [],
  }
}

export function loadPetState(): PetAppState {
  const base = createInitialPetState()
  if (typeof window === 'undefined') return base
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return base
    const parsed = JSON.parse(raw) as Partial<PetAppState>
    if (!parsed || typeof parsed !== 'object') return base
    return {
      version: CURRENT_VERSION,
      settings: {
        ...base.settings,
        ...(parsed.settings ?? {}),
      },
      pet: {
        ...base.pet,
        ...(parsed.pet ?? {}),
        pendingTouchHint: parsed.pet?.pendingTouchHint ?? null,
      },
      memories: Array.isArray(parsed.memories) ? parsed.memories : [],
      turns: Array.isArray(parsed.turns)
        ? parsed.turns.filter((t) => !t.isPending).slice(-80)
        : [],
    }
  } catch {
    return base
  }
}

export function savePetState(state: PetAppState): void {
  if (typeof window === 'undefined') return
  try {
    const toPersist: PetAppState = {
      ...state,
      turns: state.turns.filter((t) => !t.isPending).slice(-80),
    }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(toPersist))
  } catch {
    // ignore storage quota errors
  }
}

export function clearPetStorage(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}
