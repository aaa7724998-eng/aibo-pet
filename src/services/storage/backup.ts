import type { PetAppState } from '../../types/pet'
import { buildBackupDebugEnvelope } from '../debugTrace'
import { mergeWithDefaults } from './defaults'
import { loadAllChatTurnsAsync } from './turnsStore'

export function exportPetBackupJson(state: PetAppState): string {
  const safeCopy = {
    ...state,
    settings: {
      ...state.settings,
      geminiApiKey: '',
      compatApiKey: '',
    },
    turns: state.turns.filter((t) => !t.isPending),
    _debug: buildBackupDebugEnvelope(state),
  }
  return JSON.stringify(safeCopy, null, 2)
}

/**
 * Full backup export that pulls all historical turns from IndexedDB v3 `chat_turns`
 * so paginated older turns are never omitted from user backups.
 */
export async function exportPetBackupJsonAsync(state: PetAppState): Promise<string> {
  const storedTurns = await loadAllChatTurnsAsync()
  const mergedTurns = storedTurns.length >= state.turns.length ? storedTurns : state.turns
  return exportPetBackupJson({ ...state, turns: mergedTurns })
}

export function parsePetBackupJson(
  rawText: string,
  currentSettings: PetAppState['settings']
): PetAppState {
  const parsed = JSON.parse(rawText) as Partial<PetAppState>
  if (!parsed || typeof parsed !== 'object' || !parsed.pet) {
    throw new Error('備份檔格式不正確，找不到 Aibo 的資料。')
  }
  const merged = mergeWithDefaults(parsed)
  merged.settings = {
    ...merged.settings,
    geminiApiKey: merged.settings.geminiApiKey || currentSettings.geminiApiKey,
    compatApiKey: merged.settings.compatApiKey || currentSettings.compatApiKey,
  }
  return merged
}
