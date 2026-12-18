---
name: aibo-pet-android-sync
description: >-
  Use when editing aibo-pet Android native Kotlin/Java/Manifest code, Capacitor
  bridge contracts, Health Connect, sleep sensor, overlay pet service, or
  preparing an Android APK build.
---

# Aibo Pet Android Sync & Native Verification

Follow this workflow whenever modifying `android/` native code or TypeScript-to-Android bridge contracts.

## 1. Native Surface Map

- **Manifest & Entry**:
  - `android/app/src/main/AndroidManifest.xml`
  - `android/app/src/main/java/com/aibopet/app/MainActivity.java`
- **Kotlin Plugins & Services** (`android/app/src/main/java/com/aibopet/app/`):
  - Background & notifications: `PetBackgroundPlugin.kt`, `PetBackgroundWorker.kt`, `PetDailyNotificationReceiver.kt`, `PetStageRules.kt`
  - Health & sleep sensor: `PetHealthConnectPlugin.kt`, `PetSleepSensorService.kt`
  - Overlay pet: `PetOverlayService.kt`, `PetOverlayWindowHelper.kt`, `PetOverlayPetWindow.kt`, `PetOverlayPopupController.kt`, `PetOverlayLive2dHelper.kt`, `PetOverlayCopy.kt`
  - Platform helpers & security: `PetTtsHelper.kt`, `PetExportHelper.kt`, `PetLocationHelper.kt`, `PetSecretStore.kt`, `PetUpdaterPlugin.kt`, `UpdateUrlValidator.kt`
- **Native Unit Tests**:
  - `android/app/src/test/java/com/aibopet/app/PetNativeLogicTest.kt`

## 2. Contract & Security Checks

1. Run JS-side native bridge & sleep contract tests:
   ```bash
   npx vitest run src/services/nativeContract.test.ts src/services/sleepActigraphy.test.ts src/services/sleepSystem.test.ts
   ```
2. Verify `UpdateUrlValidator.kt` preserves the HTTPS official-domain allowlist and SHA-256 verification.
3. Verify `PetSecretStore.kt` and `PetExportHelper.kt` never leak API keys into exported backup files.
4. Verify graceful degradation when Health Connect, overlay, or location permissions are missing or sensor signal quality is low.

## 3. Build & Sync Sequence (Aligned with `.github/workflows/android-apk.yml`)

```bash
npm run lint && npm run check:guard && npm test && npm run build
npx cap sync android
```

When JDK 21 and Gradle cache are available:
```bash
chmod +x android/gradlew
(cd android && ./gradlew testDebugUnitTest)
```

## 4. Human-in-the-loop Release Gate

- **Do NOT push to `main`** without explicit user approval: `.github/workflows/android-apk.yml` automatically builds an APK and publishes/updates the `latest-apk` GitHub Release on every push to `main`.
