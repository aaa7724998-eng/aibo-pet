#!/usr/bin/env bash
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(git -C "$SCRIPT_DIR" rev-parse --show-toplevel 2>/dev/null || (cd "$SCRIPT_DIR/../../../.." && pwd))"
cd "$REPO_ROOT" || exit 1

RUN_FULL=0
for arg in "$@"; do
  case "$arg" in
    --full)
      RUN_FULL=1
      ;;
    -h|--help)
      echo "Usage: bash .agents/skills/aibo-pet-release-gate/scripts/preflight.sh [--full]"
      echo "  --full  Also run npm run lint && npm run check:guard && npm test && npm run build"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 2
      ;;
  esac
done

FAILURES=()
add_failure() {
  FAILURES+=("$1")
}

echo "=== Aibo Pet Preflight Gate ==="
echo "Repo: $REPO_ROOT"
echo "Branch & Status:"
git status -sb

echo ""
echo "Diff Summary (unstaged):"
git diff --stat || true
echo "Diff Summary (staged):"
git diff --cached --stat || true

echo ""
echo "[1/4] Checking for sensitive files or personal backup exports..."
while IFS= read -r -d '' file; do
  [ -z "$file" ] && continue
  base="$(basename "$file")"
  case "$base" in
    .env.example)
      ;;
    .env|.env.*|CONFIG_AI.js|aibo_train_dataset.json|NEURAL_STORAGE*.json|*backup*.json|*export*.json)
      add_failure "Sensitive or backup file present in workspace/index: $file"
      ;;
  esac
done < <(
  {
    git ls-files -z
    git ls-files --others --exclude-standard -z
  }
)

SECRET_PATTERN='AIza[0-9A-Za-z_-]{35}|sk-[A-Za-z0-9]{20,}'
SELF_REL=".agents/skills/aibo-pet-release-gate/scripts/preflight.sh"

scan_diff_for_secrets() {
  local label="$1"
  shift
  local added_lines
  added_lines="$("$@" 2>/dev/null | grep -E '^\+[^+]' || true)"
  if [ -n "$added_lines" ] && printf '%s\n' "$added_lines" | grep -qE "$SECRET_PATTERN"; then
    add_failure "Potential API key/secret literal detected in $label diff."
  fi
}

scan_diff_for_secrets "unstaged" git diff -- . ":(exclude)$SELF_REL"
scan_diff_for_secrets "staged" git diff --cached -- . ":(exclude)$SELF_REL"

while IFS= read -r -d '' ufile; do
  [ -z "$ufile" ] && continue
  [ "$ufile" = "$SELF_REL" ] && continue
  [ -f "$ufile" ] || continue
  if grep -qIE "$SECRET_PATTERN" "$ufile" 2>/dev/null; then
    add_failure "Potential API key/secret literal detected in untracked file: $ufile"
  fi
done < <(git ls-files --others --exclude-standard -z)

if [ "${#FAILURES[@]}" -eq 0 ]; then
  echo "  OK: No banned backup/env files or secret tokens found."
fi

echo ""
echo "[2/4] Running architecture & naturalness guard (scripts/check-guard.mjs)..."
if ! node scripts/check-guard.mjs; then
  add_failure "node scripts/check-guard.mjs failed."
fi

echo ""
echo "[3/4] Checking for Android native changes..."
ANDROID_CHANGES="$(
  {
    git diff --name-only HEAD -- android/ 2>/dev/null || true
    git ls-files --others --exclude-standard -- android/ 2>/dev/null || true
  } | sort -u
)"
if [ -n "$ANDROID_CHANGES" ]; then
  echo "  NOTICE: Android native files changed:"
  printf '%s\n' "$ANDROID_CHANGES" | sed 's/^/    - /'
  echo "  Required before finishing: npx cap sync android && (cd android && ./gradlew testDebugUnitTest)"
else
  echo "  OK: No android/ native changes detected."
fi

echo ""
if [ "$RUN_FULL" -eq 1 ]; then
  echo "[4/4] Running full verification suite (lint -> check:guard -> test -> build)..."
  if ! npm run lint; then
    add_failure "npm run lint failed."
  fi
  if ! npm run check:guard; then
    add_failure "npm run check:guard failed."
  fi
  if ! npm test; then
    add_failure "npm test failed."
  fi
  if ! npm run build; then
    add_failure "npm run build failed."
  fi
else
  echo "[4/4] Skipped full npm suite (run with --full or execute: npm run lint && npm run check:guard && npm test && npm run build)."
fi

echo ""
if [ "${#FAILURES[@]}" -gt 0 ]; then
  echo "Preflight Gate FAILED:" >&2
  for f in "${FAILURES[@]}"; do
    echo "  - $f" >&2
  done
  exit 1
fi

echo "Preflight Gate PASSED."
exit 0
