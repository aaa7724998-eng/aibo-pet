---
name: aibo-pet-release-gate
description: >-
  Use when verifying a completed change, preparing a commit, or cutting a release
  for aibo-pet (lint, architecture guard, unit tests, build, secret/backup checks,
  changelog check, and pre-push human approval).
---

# Aibo Pet Release Gate

Run this checklist before committing or releasing changes in `aibo-pet`.

## Steps

1. **Run the preflight guard script** (checks diff scope, secret/backup leaks, `check-guard.mjs`, and `android/` changes):
   ```bash
   bash .agents/skills/aibo-pet-release-gate/scripts/preflight.sh
   ```
   (Pass `--full` to also execute the full npm gate inside the script.)

2. **Run the mandatory `AGENTS.md` verification gate**:
   ```bash
   npm run lint && npm run check:guard && npm test && npm run build
   ```
   All four commands must exit `0`.

3. **Audit single-purpose commit scope**:
   Inspect `git status -sb` and `git diff --stat`:
   - Confirm the change targets **one subsystem** or **one bug class** (do not mix storage rewrites, UI changes, and prompt edits).
   - Confirm zero unrequested hiding of user-facing Notebook, Memory, or Resonance features behind `developerMode`.
   - Confirm targeted unit/regression tests were added or updated for any behavioral or shared-state changes.

4. **Check release metadata (if bumping a version)**:
   - Verify `package.json` `version` matches the top entry in `CHANGELOG.md`.
   - Verify `CHANGELOG.md` accurately reflects the actual commit changes.

5. **Check Android impact**:
   - If any file under `android/` or Capacitor plugin contracts changed, also follow the `aibo-pet-android-sync` skill checklist (`npx cap sync android` and `./gradlew testDebugUnitTest`).

6. **Human-in-the-loop Gate (before pushing)**:
   - **NEVER** run `git push` or publish a GitHub Release without explicit user approval.
   - Pushing to `main` automatically triggers `.github/workflows/android-apk.yml` (builds APK and updates the `latest-apk` release) and `.github/workflows/deploy.yml`.
   - Present the `git diff --stat` summary, commit message, and verification outputs to the user and wait for confirmation before pushing.
