import type { GeneratePetReplyOptions } from './aiClient'
import { assembleAmbientContext } from './contextAssembler'
import { detectMentionedMemoryIds, selectMemoriesForTurn, type HippocampusSelection } from './hippocampus'
import { ingestTurnMathMemory } from './mathMemoryEngine'
import { ingestPetReplyMathMemory } from './petSelfEngine'
import { extractLikedVoicePairs, inferUserStyleHint } from './promptBuilder'
import { resonateWithTurn, type TurnResonanceResult } from './resonanceField'
import { runExecutiveSidecar } from './tools/executiveSidecar'
import type { ExecutiveOutcome, ToolActionHandlers } from './tools/types'
import type {
  ChatTurn,
  PetAppState,
  ExpressionId,
  TurnToolChip,
} from '../types/pet'

export interface PreparedTurnContext {
  recall: HippocampusSelection
  resonanceHit: TurnResonanceResult | null
  exec: ExecutiveOutcome
  replyParams: GeneratePetReplyOptions
}

export async function prepareTurnContext(params: {
  snap: PetAppState
  text: string
  turnsForModel: ChatTurn[]
  voiceContextTurns?: ChatTurn[]
  immediateNewName?: string
  forceSearch: boolean
  now: number
  handlers: ToolActionHandlers
  onSlowToolStart: () => void
  onSlowToolEnd: () => void
}): Promise<PreparedTurnContext> {
  const {
    snap,
    text,
    turnsForModel,
    voiceContextTurns,
    immediateNewName,
    forceSearch,
    now,
    handlers,
    onSlowToolStart,
    onSlowToolEnd,
  } = params

  const recall = await selectMemoriesForTurn({
    memories: snap.memories,
    queryText: text,
    settings: snap.settings,
    recentTurns: snap.turns,
    crossModal: {
      wishlist: snap.wishlist,
      diary: snap.diary,
      postcards: snap.outing.postcards, archives: snap.chatArchives,
    },
    nowMs: now,
    coreLimit: 3,
    recalledLimit: 3,
    wantQueryVector: true,
  })

  const ambient = assembleAmbientContext({
    state: snap,
    userText: text,
    nowMs: now,
  })
  const likedVoicePairs = extractLikedVoicePairs(voiceContextTurns ?? snap.turns, 2)
  const userStyleHint = inferUserStyleHint(turnsForModel)

  const resonanceHit = text
    ? resonateWithTurn({
        state: snap,
        userText: text,
        queryVector: recall.queryVector,
        nowMs: now,
      })
    : null

  const exec = text
    ? await runExecutiveSidecar({
        state: snap,
        userText: text,
        queryVector: recall.queryVector,
        toolFormBoosts: resonanceHit?.toolFormBoosts,
        forceSearch,
        nowMs: now,
        handlers,
        onSlowToolStart,
        onSlowToolEnd,
      })
    : { sensoryNote: '', searchFact: '', chips: [], ranTools: [], usedExecutiveLlm: false }

  const combinedSubconsciousNote = [exec.sensoryNote, resonanceHit?.implicitContextNote]
    .map((s) => s?.trim())
    .filter(Boolean)
    .join('；')
    .slice(0, 140)

  const effectivePet = immediateNewName
    ? { ...snap.pet, ownerName: immediateNewName }
    : snap.pet
  const petForTurn =
    snap.outing.activeTrip && !snap.pet.pendingTouchHint
      ? {
          ...effectivePet,
          pendingTouchHint: `你正背小背包在「${snap.outing.activeTrip.spotName}」散步，邊走邊回對方`,
        }
      : effectivePet

  const replyParams: GeneratePetReplyOptions = {
    settings: snap.settings,
    pet: petForTurn,
    memories: snap.memories,
    coreMemories: recall.core,
    recalledMemories: recall.recalled,
    wovenMemoryHints: recall.wovenHints,
    likedVoicePairs,
    userStyleHint,
    weatherHint: exec.ranTools.includes('get_weather_detail') ? '' : ambient.weatherHint,
    sleepHint: ambient.sleepHint,
    extraContext: ambient.extraContext,
    subconsciousNote: combinedSubconsciousNote,
    searchFact: exec.searchFact,
    turns: turnsForModel,
  }

  return { recall, resonanceHit, exec, replyParams }
}

export function applyAssistantBubblePatch(
  prev: PetAppState,
  params: {
    assistantId: string
    visibleBubbles: string[]
    fullReply: string
    expr: ExpressionId
    finishedAt: number
    isLast: boolean
    resolvedOpenLoopId: string | null
    resonanceHit: TurnResonanceResult | null
    chips: TurnToolChip[]
  }
): PetAppState {
  const {
    assistantId,
    visibleBubbles,
    fullReply,
    expr,
    finishedAt,
    isLast,
    resolvedOpenLoopId,
    resonanceHit,
    chips,
  } = params

  const mentionedIds = isLast
    ? new Set(detectMentionedMemoryIds(fullReply, prev.memories))
    : null
  const needMemPatch =
    isLast && ((mentionedIds && mentionedIds.size > 0) || Boolean(resolvedOpenLoopId))

  return {
    ...prev,
    pet: {
      ...prev.pet,
      activeExpression: expr,
      ...(isLast
        ? {
            totalChats: prev.pet.totalChats + 1,
            lastInteractionAt: finishedAt,
            lastChatAt: finishedAt,
          }
        : {}),
    },
    ...(isLast
      ? {
          resonance: {
            ...(prev.resonance ?? {}),
            ...(resonanceHit ? { emaForm: resonanceHit.turnForm } : {}),
            unansweredProactiveCount: 0,
          },
        }
      : {}),
    ...(needMemPatch
      ? {
          memories: prev.memories.map((m) => {
            const touched = mentionedIds?.has(m.id)
            const isResolvedLoop = resolvedOpenLoopId === m.id
            if (!touched && !isResolvedLoop) return m
            return {
              ...m,
              ...(touched
                ? {
                    lastMentionedAt: finishedAt,
                    mentionCount: (m.mentionCount ?? 0) + 1,
                  }
                : {}),
              ...(isResolvedLoop ? { openLoopResolvedAt: finishedAt } : {}),
            }
          }),
        }
      : {}),
    turns: prev.turns.map((t) =>
      t.id === assistantId
        ? {
            ...t,
            bubbles: visibleBubbles,
            isPending: !isLast,
            createdAt: finishedAt,
            ...(isLast && chips.length > 0 ? { toolChips: chips } : {}),
          }
        : t
    ),
  }
}

export function computePostReplyMemoryIngest(params: {
  latestSnap: PetAppState
  userText: string
  previousPetPrompt: string
  queryVector?: number[] | null
  replyBubbles: string[]
  immediateNewName?: string
  ingestedAt: number
}) {
  const {
    latestSnap,
    userText,
    previousPetPrompt,
    queryVector,
    replyBubbles,
    immediateNewName,
    ingestedAt,
  } = params

  const autoMemoryOn = latestSnap.settings.backgroundMemory !== false
  let bondDelta = userText.length >= 24 ? 2 : 1
  let detectedOwnerName = immediateNewName
  let updatedMemories = latestSnap.memories
  let savedMemText: string | undefined
  let reinforcedMemText: string | undefined
  let petSelfAddedText: string | undefined
  const newMemoriesToEmbed: Array<{ id: string; text: string }> = []
  const ingestSummary: {
    ownerAction: 'added' | 'reinforced' | 'dropped'
    ownerId?: string
    petAction: 'added' | 'reinforced' | 'dropped'
    petId?: string
  } = { ownerAction: 'dropped', petAction: 'dropped' }

  if (autoMemoryOn) {
    const mathRes = ingestTurnMathMemory({
      userText, previousPetPrompt, queryVector, turns: latestSnap.turns,
      existingMemories: latestSnap.memories,
      currentOwnerName: immediateNewName || latestSnap.pet.ownerName, nowMs: ingestedAt,
    })

    const petSelfRes = ingestPetReplyMathMemory({
      replyText: replyBubbles.join(' ||| '), existingMemories: mathRes.memories,
      wishlist: latestSnap.wishlist, nowMs: ingestedAt,
    })

    bondDelta = mathRes.bondDelta
    detectedOwnerName = mathRes.detectedOwnerName || immediateNewName
    updatedMemories = petSelfRes.memories

    if (mathRes.addedMemory) {
      savedMemText = mathRes.addedMemory.text
      newMemoriesToEmbed.push({ id: mathRes.addedMemory.id, text: mathRes.addedMemory.text })
      ingestSummary.ownerAction = 'added'
      ingestSummary.ownerId = mathRes.addedMemory.id
    } else if (mathRes.reinforcedMemory) {
      ingestSummary.ownerAction = 'reinforced'
      ingestSummary.ownerId = mathRes.reinforcedMemory.id
      if ((mathRes.reinforcedMemory.reinforcements ?? 1) === 2) {
        reinforcedMemText = mathRes.reinforcedMemory.text
      }
    }
    if (petSelfRes.addedMemory) {
      petSelfAddedText = petSelfRes.addedMemory.text
      newMemoriesToEmbed.push({ id: petSelfRes.addedMemory.id, text: petSelfRes.addedMemory.text })
      ingestSummary.petAction = 'added'
      ingestSummary.petId = petSelfRes.addedMemory.id
    } else if (petSelfRes.reinforcedMemory) {
      ingestSummary.petAction = 'reinforced'
      ingestSummary.petId = petSelfRes.reinforcedMemory.id
    }
  }

  return {
    autoMemoryOn, bondDelta, detectedOwnerName, updatedMemories,
    savedMemText, reinforcedMemText, petSelfAddedText, newMemoriesToEmbed, ingestSummary,
  }
}

export function applyProactiveBubblePatch(
  prev: PetAppState,
  params: {
    assistantId: string; visibleBubbles: string[]; expr: ExpressionId
    finishedAt: number; isLast: boolean; firedAtomIds: string[]; homeWhisper: string
  }
): PetAppState {
  const { assistantId, visibleBubbles, expr, finishedAt, isLast, firedAtomIds, homeWhisper } = params
  const nextHistory = { ...(prev.resonance?.proactiveHistory ?? {}) }
  for (const aid of firedAtomIds) nextHistory[aid] = finishedAt
  const mentionedIds = isLast
    ? new Set(detectMentionedMemoryIds(visibleBubbles.join(' '), prev.memories))
    : null
  return {
    ...prev,
    pet: { ...prev.pet, activeExpression: expr },
    ...(mentionedIds && mentionedIds.size > 0
      ? {
          memories: prev.memories.map((m) =>
            mentionedIds.has(m.id)
              ? { ...m, lastMentionedAt: finishedAt, mentionCount: (m.mentionCount ?? 0) + 1 }
              : m
          ),
        }
      : {}),
    ...(isLast
      ? {
          resonance: {
            ...(prev.resonance ?? {}),
            lastProactiveAt: finishedAt,
            proactiveHistory: nextHistory,
            unansweredProactiveCount: (prev.resonance?.unansweredProactiveCount ?? 0) + 1,
            lastProactiveSummary: homeWhisper,
          },
        }
      : {}),
    turns: prev.turns.map((t) =>
      t.id === assistantId
        ? { ...t, bubbles: visibleBubbles, isPending: !isLast, createdAt: finishedAt, isProactive: true }
        : t
    ),
  }
}

export function applyTurnLikeToggleState(
  prev: PetAppState,
  turnId: string,
  nowMs = Date.now()
): { nextState: PetAppState; updatedTurn?: ChatTurn; toastText?: string } {
  const target = prev.turns.find((t) => t.id === turnId)
  if (!target) return { nextState: prev }
  const nextLiked = !target.liked
  const updatedTurn: ChatTurn = {
    ...target,
    liked: nextLiked,
    needsFix: nextLiked ? false : target.needsFix,
  }
  let nextMemories = prev.memories
  let toastText: string | undefined
  if (nextLiked && target.role === 'assistant' && !target.isError && !target.isPending) {
    const petRes = ingestPetReplyMathMemory({
      replyText: target.bubbles.join(' ||| '),
      liked: true,
      existingMemories: prev.memories,
      nowMs,
    })
    nextMemories = petRes.memories
    toastText = petRes.addedMemory
      ? `★ 已記住這句語氣，也收進她的記憶：${petRes.addedMemory.text}`
      : '★ 已記住這句自然語氣'
  } else if (nextLiked) {
    toastText = '★ 已記住這句自然語氣'
  }
  return {
    nextState: {
      ...prev,
      memories: nextMemories,
      turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
    },
    updatedTurn,
    toastText,
  }
}

export function applyTurnFixToggleState(
  prev: PetAppState,
  turnId: string
): { nextState: PetAppState; updatedTurn?: ChatTurn; toastText?: string } {
  const target = prev.turns.find((t) => t.id === turnId)
  if (!target) return { nextState: prev }
  const nextFix = !target.needsFix
  const updatedTurn: ChatTurn = {
    ...target,
    needsFix: nextFix,
    liked: nextFix ? false : target.liked,
  }
  return {
    nextState: {
      ...prev,
      turns: prev.turns.map((t) => (t.id === turnId ? updatedTurn : t)),
    },
    updatedTurn,
    toastText: nextFix ? '🛠 已標記待精修（只用於匯出微調資料，不影響對話）' : undefined,
  }
}

export function applyPostReplyBondAndMemoryPatch(
  prev: PetAppState,
  params: {
    ingest: ReturnType<typeof computePostReplyMemoryIngest>
    stageUpLevel: number | null
    logDayKey: string
  }
): PetAppState {
  const { ingest, stageUpLevel, logDayKey } = params
  const nextBond = prev.pet.bond + ingest.bondDelta
  return {
    ...prev,
    pet: {
      ...prev.pet,
      bond: nextBond,
      ownerName: ingest.detectedOwnerName || prev.pet.ownerName,
    },
    ...(ingest.autoMemoryOn ? { memories: ingest.updatedMemories } : {}),
    ...(stageUpLevel !== null
      ? {
          dailyLogs: {
            ...prev.dailyLogs,
            [logDayKey]: {
              ...(prev.dailyLogs[logDayKey] ?? {
                dateKey: logDayKey,
                chatCount: 0,
                photosShared: 0,
                petsToday: 0,
                overlayPetsToday: 0,
                snacksToday: [],
                overlaySnacksToday: 0,
                gomokuPlayed: 0,
                gomokuUserWins: 0,
                gomokuPetWins: 0,
              }),
              stageUpTo: stageUpLevel as 2 | 3 | 4,
            },
          },
        }
      : {}),
  }
}

