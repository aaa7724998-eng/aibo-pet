import { DEFAULT_SETTINGS, normalizeGeminiModelId } from '../../config/models'
import type { PetAppState } from '../../types/pet'

export const LEGACY_LS_KEY = 'aibo_pet_state_v1'
export const CURRENT_VERSION = 5
export const CURRENT_MEMORY_RULE_VERSION = 4

export const MAX_STORED_TURNS = 2000
export const INITIAL_LOADED_TURNS = 80

export const MEDIA_REF_PREFIX = '__idb_media__:'
export const MEDIA_RECONSTRUCT_PREVIEW = '__idb_preview_from_b64__'

export function getLocalDateKey(now = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function createInitialPetState(now = Date.now()): PetAppState {
  const todayKey = getLocalDateKey(new Date(now))
  return {
    version: CURRENT_VERSION,
    memoryRuleVersion: CURRENT_MEMORY_RULE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    pet: {
      name: 'Aibo',
      ownerName: '',
      bond: 0,
      firstMetAt: now,
      lastInteractionAt: now,
      lastChatAt: now,
      totalChats: 0,
      totalPets: 0,
      totalSnacks: 0,
      pendingTouchHint: null,
      activeExpression: 'default',
    },
    memories: [],
    turns: [],
    weather: {
      current: null,
      manualCity: '',
      accessoryMode: 'auto',
    },
    hydration: {
      dateKey: todayKey,
      todayMl: 0,
      goalMl: 2000,
      cupsToday: 0,
      lastDrinkAt: null,
      logs: [],
      history: {},
      streakDays: 0,
    },
    pomodoro: {
      dateKey: todayKey,
      todaySessions: 0,
      todayMinutes: 0,
      focusPresetMin: 25,
      breakPresetMin: 5,
      streakDays: 0,
      logs: [],
    },
    sleep: {
      isSleeping: false,
      sleepStartedAt: null,
      sessions: [],
    },
    diary: [],
    dailyLogs: {},
    outing: {
      activeTrip: null,
      postcards: [],
      souvenirs: [],
      visitedSpotIds: [],
    },
    gomokuStats: { userWins: 0, aiboWins: 0, draws: 0 },
    chessStats: { userWins: 0, aiboWins: 0, draws: 0 },
    wishlist: [
      {
        id: 'wish_seed_sunset',
        text: '想跟你一起看一次海邊的夕陽',
        owner: 'aibo',
        done: false,
        createdAt: now,
      },
      {
        id: 'wish_seed_boardgame',
        text: '想安安靜靜跟你下完一盤棋',
        owner: 'aibo',
        done: false,
        createdAt: now - 1000,
      },
    ],
    resonance: {
      unansweredProactiveCount: 0,
      proactiveHistory: {},
    },
    chatArchives: [],
  }
}

export function pruneDailyLogs(
  rawLogs: Record<string, PetAppState['dailyLogs'][string]> | undefined
): PetAppState['dailyLogs'] {
  if (!rawLogs || typeof rawLogs !== 'object') return {}
  const keys = Object.keys(rawLogs)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort()
    .slice(-7)
  const out: PetAppState['dailyLogs'] = {}
  for (const k of keys) {
    const item = rawLogs[k]
    if (!item || typeof item !== 'object') continue
    out[k] = {
      dateKey: k,
      chatCount: Number(item.chatCount) || 0,
      photosShared: Number(item.photosShared) || 0,
      petsToday: Number(item.petsToday) || 0,
      overlayPetsToday: Number(item.overlayPetsToday) || 0,
      snacksToday: Array.isArray(item.snacksToday) ? item.snacksToday.slice(-12) : [],
      overlaySnacksToday: Number(item.overlaySnacksToday) || 0,
      gomokuPlayed: Number(item.gomokuPlayed) || 0,
      gomokuUserWins: Number(item.gomokuUserWins) || 0,
      gomokuPetWins: Number(item.gomokuPetWins) || 0,
      stageUpTo: item.stageUpTo,
      weatherSummary: typeof item.weatherSummary === 'string' ? item.weatherSummary : undefined,
      outingsToday: Array.isArray(item.outingsToday) ? item.outingsToday.slice(-6) : undefined,
      wishesDoneToday: Array.isArray(item.wishesDoneToday)
        ? item.wishesDoneToday.slice(-4)
        : undefined,
      openedAt: typeof item.openedAt === 'number' ? item.openedAt : undefined,
    }
  }
  return out
}

export function mergeWithDefaults(raw: Partial<PetAppState> | null | undefined): PetAppState {
  const base = createInitialPetState()
  if (!raw || typeof raw !== 'object') return base

  const todayKey = getLocalDateKey()
  const rawHydration = raw.hydration
  const preservedHistory: Record<string, number> = {
    ...(rawHydration?.history && typeof rawHydration.history === 'object'
      ? rawHydration.history
      : {}),
  }
  if (rawHydration?.dateKey && rawHydration.dateKey !== todayKey && rawHydration.todayMl > 0) {
    preservedHistory[rawHydration.dateKey] = rawHydration.todayMl
  }
  const hydration =
    rawHydration && rawHydration.dateKey === todayKey
      ? {
          ...base.hydration,
          ...rawHydration,
          logs: Array.isArray(rawHydration.logs) ? rawHydration.logs : [],
          history: preservedHistory,
          streakDays: Number(rawHydration.streakDays) || 0,
        }
      : {
          ...base.hydration,
          goalMl: rawHydration?.goalMl ?? base.hydration.goalMl,
          history: preservedHistory,
          streakDays: Number(rawHydration?.streakDays) || 0,
          lastGoalDate: rawHydration?.lastGoalDate,
          dateKey: todayKey,
        }

  const rawPomodoro = raw.pomodoro
  const pomodoro =
    rawPomodoro && rawPomodoro.dateKey === todayKey
      ? {
          ...base.pomodoro,
          ...rawPomodoro,
          breakPresetMin: rawPomodoro.breakPresetMin ?? base.pomodoro.breakPresetMin,
          logs: Array.isArray(rawPomodoro.logs) ? rawPomodoro.logs : [],
          streakDays: Number(rawPomodoro.streakDays) || 0,
        }
      : {
          ...base.pomodoro,
          focusPresetMin: rawPomodoro?.focusPresetMin ?? base.pomodoro.focusPresetMin,
          breakPresetMin: rawPomodoro?.breakPresetMin ?? base.pomodoro.breakPresetMin,
          streakDays: Number(rawPomodoro?.streakDays) || 0,
          lastActiveDate: rawPomodoro?.lastActiveDate,
          dateKey: todayKey,
        }

  const rawSleep = raw.sleep
  const sleep =
    rawSleep && typeof rawSleep === 'object'
      ? {
          isSleeping: Boolean(rawSleep.isSleeping && typeof rawSleep.sleepStartedAt === 'number'),
          sleepStartedAt: typeof rawSleep.sleepStartedAt === 'number' ? rawSleep.sleepStartedAt : null,
          sessions: Array.isArray(rawSleep.sessions) ? rawSleep.sessions.slice(0, 30) : [],
          lastConsolidatedAt:
            typeof rawSleep.lastConsolidatedAt === 'number' ? rawSleep.lastConsolidatedAt : undefined,
        }
      : base.sleep

  const rawOuting = raw.outing
  const outing =
    rawOuting && typeof rawOuting === 'object'
      ? {
          activeTrip: rawOuting.activeTrip ?? null,
          postcards: Array.isArray(rawOuting.postcards) ? rawOuting.postcards.slice(0, 24) : [],
          souvenirs: Array.isArray(rawOuting.souvenirs) ? rawOuting.souvenirs.slice(0, 60) : [],
          visitedSpotIds: Array.isArray(rawOuting.visitedSpotIds) ? rawOuting.visitedSpotIds : [],
        }
      : base.outing

  const gomokuStats =
    raw.gomokuStats && typeof raw.gomokuStats === 'object'
      ? {
          userWins: Number(raw.gomokuStats.userWins) || 0,
          aiboWins: Number(raw.gomokuStats.aiboWins) || 0,
          draws: Number(raw.gomokuStats.draws) || 0,
        }
      : base.gomokuStats

  const chessStats =
    raw.chessStats && typeof raw.chessStats === 'object'
      ? {
          userWins: Number(raw.chessStats.userWins) || 0,
          aiboWins: Number(raw.chessStats.aiboWins) || 0,
          draws: Number(raw.chessStats.draws) || 0,
        }
      : base.chessStats

  const wishlist = Array.isArray(raw.wishlist) ? raw.wishlist.slice(0, 50) : base.wishlist

  return {
    version: CURRENT_VERSION,
    memoryRuleVersion: typeof raw.memoryRuleVersion === 'number' ? raw.memoryRuleVersion : 0,
    settings: {
      ...base.settings,
      ...(raw.settings ?? {}),
      geminiModel: normalizeGeminiModelId(raw.settings?.geminiModel ?? base.settings.geminiModel),
      geminiCustomModel: raw.settings?.geminiCustomModel?.trim()
        ? normalizeGeminiModelId(raw.settings.geminiCustomModel)
        : '',
    },
    pet: {
      ...base.pet,
      ...(raw.pet ?? {}),
      lastChatAt:
        typeof raw.pet?.lastChatAt === 'number'
          ? raw.pet.lastChatAt
          : typeof raw.pet?.lastInteractionAt === 'number'
            ? raw.pet.lastInteractionAt
            : base.pet.lastChatAt,
      pendingTouchHint: raw.pet?.pendingTouchHint ?? null,
    },
    memories: Array.isArray(raw.memories) ? raw.memories : [],
    turns: Array.isArray(raw.turns)
      ? raw.turns.filter((t) => !t.isPending).slice(-MAX_STORED_TURNS)
      : [],
    weather: {
      ...base.weather,
      ...(raw.weather ?? {}),
    },
    hydration,
    pomodoro,
    sleep,
    diary: Array.isArray(raw.diary) ? raw.diary.slice(0, 30) : [],
    dailyLogs: pruneDailyLogs(raw.dailyLogs),
    outing,
    gomokuStats,
    chessStats,
    wishlist,
    resonance:
      raw.resonance && typeof raw.resonance === 'object'
        ? {
            ...base.resonance,
            ...raw.resonance,
            proactiveHistory:
              raw.resonance.proactiveHistory && typeof raw.resonance.proactiveHistory === 'object'
                ? raw.resonance.proactiveHistory
                : {},
          }
        : base.resonance,
    chatArchives: Array.isArray(raw.chatArchives) ? raw.chatArchives.slice(0, 30) : [],
  }
}
