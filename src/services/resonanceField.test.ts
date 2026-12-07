import { describe, expect, it } from 'vitest'
import {
  ATOM_REFRACTORY_MS,
  blendEmaForm,
  encodeTextDynamicForm,
  evaluateProactiveEmergence,
  PROACTIVE_GLOBAL_COOLDOWN_MS,
  resonateWithTurn,
} from './resonanceField'
import { createInitialPetState } from './storage'

const NOW = 1_735_000_000_000

describe('resonanceField: 256+8 hybrid cognitive form & autonomous proactive emergence', () => {
  it('encodes emotional/energy states and blends EMA emotional inertia smoothly', () => {
    const tired = encodeTextDynamicForm('好累好煩什麼都不想動', NOW)
    expect(tired.energy).toBeLessThan(-0.4)
    expect(tired.mood).toBeLessThan(-0.3)
    expect(tired.careNeed).toBeGreaterThan(0.7)

    const cheerful = encodeTextDynamicForm('哈哈今天超開心', NOW)
    const blended = blendEmaForm(tired, cheerful, 0.5)
    expect(blended.mood).toBeGreaterThan(tired.mood)
    expect(blended.mood).toBeLessThan(cheerful.mood)
  })

  it('resonates implicitly with unspoken sleep/rain telemetry even with zero keyword overlap', () => {
    const state = createInitialPetState(NOW)
    state.sleep.sessions = [
      {
        id: 's_short',
        startTimeMs: NOW - 10 * 3_600_000,
        endTimeMs: NOW - 5.2 * 3_600_000,
        durationMin: 285, // 4h45m
        score: 52,
        source: 'companion',
      },
    ]
    state.weather.current = {
      city: '台北',
      temperatureC: 15,
      condition: 'rainy',
      conditionLabel: '陰雨',
      emoji: '🌧️',
      isDay: true,
      precipProbPct: 80,
      updatedAt: NOW - 30 * 60_000,
    }

    const res = resonateWithTurn({
      state,
      userText: '欸好煩喔今天完全不想動', // zero sleep/weather keywords!
      nowMs: NOW,
    })

    expect(res.implicitContextNote).toContain('4 小時 45 分')
    expect(res.topAtoms.some((h) => h.atom.kind === 'telemetry')).toBe(true)
  })

  it('fires proactive topic emergence when threshold crossed and enforces all 3 cat brakes', () => {
    const state = createInitialPetState(NOW - 8 * 3_600_000)
    state.pet.lastChatAt = NOW - 6 * 3_600_000
    state.memories = [
      {
        id: 'm_loop',
        text: '今天下午大公司面試',
        createdAt: NOW - 24 * 3_600_000,
        source: 'auto',
        kind: 'episode',
        openLoopDueAt: NOW - 3_600_000, // due 1h ago
      },
    ]

    const fired = evaluateProactiveEmergence({ state, nowMs: NOW })
    expect(fired.shouldFire).toBe(true)
    expect(fired.topicSeed).toContain('面試')
    expect(fired.homeWhisper).toContain('面試')
    expect(fired.nativeSeedText).toContain('面試')
    expect(fired.firedAtomIds).toContain('open_loop:m_loop')

    // Brake 1: No-Nag Backoff when user hasn't replied to last proactive opener
    state.resonance = { unansweredProactiveCount: 1 }
    const noNag = evaluateProactiveEmergence({ state, nowMs: NOW })
    expect(noNag.shouldFire).toBe(false)
    expect(noNag.blockedReason).toBe('waiting_for_user_reply')

    // Brake 2: Global cooldown within 3h
    state.resonance = {
      unansweredProactiveCount: 0,
      lastProactiveAt: NOW - PROACTIVE_GLOBAL_COOLDOWN_MS + 60_000,
    }
    const cooled = evaluateProactiveEmergence({ state, nowMs: NOW })
    expect(cooled.shouldFire).toBe(false)
    expect(cooled.blockedReason).toBe('global_cooldown')

    // Brake 3: Atom refractory period demotes recently brought-up atom for 16h
    state.resonance = {
      unansweredProactiveCount: 0,
      lastProactiveAt: NOW - PROACTIVE_GLOBAL_COOLDOWN_MS - 60_000,
      proactiveHistory: {
        'open_loop:m_loop': NOW - ATOM_REFRACTORY_MS + 60_000,
      },
    }
    const refractory = evaluateProactiveEmergence({ state, nowMs: NOW })
    expect(refractory.topAtoms.find((h) => h.atom.id === 'open_loop:m_loop')?.atom.inRefractory).toBe(true)
  })
})
