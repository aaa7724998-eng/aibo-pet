import type { ChatTurn, PetProfile } from '../types/pet'
import { getBondStage } from './bondStages'

export type TrainingRating = '滿意' | '需要精修' | '待評價'

export interface AlpacaEntry {
  instruction: string
  input: string
  output: string
  rating: TrainingRating
  /** Bond stage id at export time (shy / warming / cozy / bonded) */
  stage: string
}

export interface TrainingExportOptions {
  /** Keep only turns the user explicitly starred or marked as needs-fix. Default: false */
  onlyRated?: boolean
}

function joinBubbles(turn: ChatTurn): string {
  return turn.bubbles
    .map((b) => b.trim())
    .filter(Boolean)
    .join(' ||| ')
}

function plainUserText(turn: ChatTurn): string {
  return turn.bubbles
    .map((b) => b.trim())
    .filter(Boolean)
    .join('\n')
}

/**
 * Converts user→assistant chat turn pairs into Unsloth-compatible Alpaca JSON entries.
 * ★ liked → 滿意, 🛠 needsFix → 需要精修, otherwise 待評價.
 * Errors, pending bubbles and photo-only turns without text are skipped.
 */
export function exportAlpacaDataset(
  turns: ChatTurn[],
  pet: Pick<PetProfile, 'name' | 'ownerName' | 'bond'>,
  options: TrainingExportOptions = {}
): AlpacaEntry[] {
  const stage = getBondStage(pet.bond)
  const instruction =
    `妳是 ${pet.name}，一隻慢慢跟 ${pet.ownerName} 變熟的小寵物（目前階段：${stage.title}）。` +
    `${stage.voicePrompt}` +
    `請用自然的台灣日常口語，像 LINE 短訊一樣回覆，多則短訊以 ||| 分隔。`

  const out: AlpacaEntry[] = []
  for (let i = 0; i < turns.length - 1; i++) {
    const user = turns[i]
    const reply = turns[i + 1]
    if (user.role !== 'user' || reply.role !== 'assistant') continue
    if (user.isPending || reply.isPending || reply.isError) continue
    const input = plainUserText(user)
    const output = joinBubbles(reply)
    if (!input || !output) continue

    const rating: TrainingRating = reply.needsFix ? '需要精修' : reply.liked ? '滿意' : '待評價'
    if (options.onlyRated && rating === '待評價') continue

    out.push({ instruction, input, output, rating, stage: stage.id })
  }
  return out
}

export function exportAlpacaDatasetJson(
  turns: ChatTurn[],
  pet: Pick<PetProfile, 'name' | 'ownerName' | 'bond'>,
  options: TrainingExportOptions = {}
): string {
  return JSON.stringify(exportAlpacaDataset(turns, pet, options), null, 2)
}
