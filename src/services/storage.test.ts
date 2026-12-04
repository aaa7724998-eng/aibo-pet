import { describe, expect, it } from 'vitest'
import {
  collectMediaRefKeys,
  createInitialPetState,
  dehydrateStateMedia,
  exportPetBackupJson,
  hydrateStateMedia,
  MEDIA_REF_PREFIX,
  parsePetBackupJson,
} from './storage'

describe('storage: IndexedDB v2 media separation & compatibility', () => {
  it('dehydrates chat photos and postcards into media map and deduplicates canonical previewUrl', () => {
    const state = createInitialPetState(1_700_000_000_000)
    const rawB64 = 'SGVsbG8gQWlibyBQaG90bw=='
    const canonicalPreview = `data:image/jpeg;base64,${rawB64}`
    const postcardDataUrl = 'data:image/jpeg;base64,UE9TVENBUkRfREFUQQ=='

    state.turns = [
      {
        id: 't1',
        role: 'user',
        bubbles: ['你看我拍的貓'],
        images: [
          {
            id: 'img_1',
            mimeType: 'image/jpeg',
            base64: rawB64,
            previewUrl: canonicalPreview,
          },
        ],
        createdAt: 1_700_000_001_000,
      },
    ]
    state.outing.postcards = [
      {
        id: 'pc_1',
        kind: 'solo_trip',
        placeLabel: '大安森林公園',
        weatherLabel: '晴天 24°C',
        caption: '去吹了風',
        imageDataUrl: postcardDataUrl,
        createdAt: 1_700_000_002_000,
      },
    ]

    const { lightState, mediaEntries } = dehydrateStateMedia(state)

    // Light state holds tiny ref tokens instead of raw base64 blobs
    expect(lightState.turns[0].images?.[0].base64).toBe(`${MEDIA_REF_PREFIX}img:img_1:b64`)
    expect(lightState.outing.postcards[0].imageDataUrl).toBe(`${MEDIA_REF_PREFIX}postcard:pc_1`)

    // Canonical previewUrl is reconstructed on hydrate rather than duplicated in media store
    expect(mediaEntries.size).toBe(2)
    expect(mediaEntries.get('img:img_1:b64')).toBe(rawB64)
    expect(mediaEntries.get('postcard:pc_1')).toBe(postcardDataUrl)

    // collectMediaRefKeys discovers all referenced keys cleanly
    const refKeys = collectMediaRefKeys(lightState)
    expect(refKeys).toEqual(['img:img_1:b64', 'postcard:pc_1'])

    // Hydrate restores exact original values
    const restored = hydrateStateMedia(lightState, mediaEntries)
    expect(restored.turns[0].images?.[0].base64).toBe(rawB64)
    expect(restored.turns[0].images?.[0].previewUrl).toBe(canonicalPreview)
    expect(restored.outing.postcards[0].imageDataUrl).toBe(postcardDataUrl)
  })

  it('preserves legacy inline base64 images seamlessly during hydrate (v1 -> v2 migration)', () => {
    const legacy = createInitialPetState()
    legacy.turns = [
      {
        id: 't_old',
        role: 'user',
        bubbles: ['舊版照片'],
        images: [
          {
            id: 'img_old',
            mimeType: 'image/png',
            base64: 'TEVHQUNZ',
            previewUrl: 'data:image/png;base64,TEVHQUNZ',
          },
        ],
        createdAt: 1_700_000_000_000,
      },
    ]

    const hydrated = hydrateStateMedia(legacy, new Map())
    expect(hydrated.turns[0].images?.[0].base64).toBe('TEVHQUNZ')
    expect(hydrated.turns[0].images?.[0].previewUrl).toBe('data:image/png;base64,TEVHQUNZ')
  })

  it('exports full media in backup JSON while stripping API keys', () => {
    const state = createInitialPetState()
    state.settings.geminiApiKey = 'SECRET_GEMINI_KEY'
    state.settings.compatApiKey = 'SECRET_COMPAT_KEY'
    state.outing.postcards = [
      {
        id: 'pc_backup',
        kind: 'photo_outing',
        placeLabel: '河濱步道',
        weatherLabel: '微風',
        caption: '傍晚超美',
        imageDataUrl: 'data:image/jpeg;base64,QkFDS1VQ',
        createdAt: 1_700_000_003_000,
      },
    ]

    const json = exportPetBackupJson(state)
    expect(json).not.toContain('SECRET_GEMINI_KEY')
    expect(json).not.toContain('SECRET_COMPAT_KEY')
    expect(json).toContain('data:image/jpeg;base64,QkFDS1VQ')

    const parsed = parsePetBackupJson(json, state.settings)
    expect(parsed.settings.geminiApiKey).toBe('SECRET_GEMINI_KEY')
    expect(parsed.outing.postcards[0].imageDataUrl).toBe('data:image/jpeg;base64,QkFDS1VQ')
  })
})
