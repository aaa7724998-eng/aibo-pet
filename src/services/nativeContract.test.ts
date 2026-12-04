import { describe, expect, it } from 'vitest'
import pluginKt from '../../android/app/src/main/java/com/aibopet/app/PetBackgroundPlugin.kt?raw'
import workerKt from '../../android/app/src/main/java/com/aibopet/app/PetBackgroundWorker.kt?raw'
import overlayKt from '../../android/app/src/main/java/com/aibopet/app/PetOverlayService.kt?raw'
import stageRulesKt from '../../android/app/src/main/java/com/aibopet/app/PetStageRules.kt?raw'
import updaterKt from '../../android/app/src/main/java/com/aibopet/app/PetUpdaterPlugin.kt?raw'
import validatorKt from '../../android/app/src/main/java/com/aibopet/app/UpdateUrlValidator.kt?raw'
import overlayHtml from '../../public/overlay-pet.html?raw'
import { BOND_STAGES } from './bondStages'

describe('Cross-layer TypeScript <-> Android Kotlin contract guards', () => {
  it('keeps all 4 TypeScript BondStageIds aligned with Android PetStageRules.kt', () => {
    for (const stage of BOND_STAGES) {
      expect(stageRulesKt).toContain(`"${stage.id}"`)
    }

    // Ensure worker and overlay service delegate to PetStageRules rather than raw "close" checks
    expect(workerKt).toContain('PetStageRules.normalizeStage')
    expect(workerKt).not.toContain('"close"')
    expect(overlayKt).toContain('PetStageRules.normalizeStage')
    expect(overlayKt).not.toContain('"close"')
  })

  it('keeps overlay Live2D reaction names aligned between PetOverlayService.kt and overlay-pet.html', () => {
    expect(overlayHtml).toContain("kind === 'snack'")
    expect(overlayHtml).toContain("kind === 'pet'")
    expect(overlayKt).toContain('triggerLive2d("snack")')
    expect(overlayKt).toContain('triggerLive2d("pet")')
    expect(overlayKt).not.toContain('triggerLive2d("feed")')
  })

  it('enforces encrypted API key storage and fail-closed APK updater checks on Android', () => {
    expect(pluginKt).toContain('PetSecretStore.saveApiKey')
    expect(workerKt).toContain('PetSecretStore.loadApiKey')
    expect(updaterKt).toContain('UpdateUrlValidator.requireValidSha256')
    expect(validatorKt).toContain('REPO_PATH_PREFIX')
  })
})
