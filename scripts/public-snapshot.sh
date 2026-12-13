#!/bin/sh
# Builds a public copy of Zaru AI with no git history and no personal files, then scans it for personal data.
#   scripts/public-snapshot.sh [target]   (default: ~/portfolio/zaru-ai)
# Publishing the result is a separate, manual step.
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TARGET="${1:-$HOME/portfolio/zaru-ai}"
mkdir -p "$TARGET"
# Keep the target's own .git so updates become new commits there.
find "$TARGET" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +

cd "$ROOT"
git ls-files -z \
  | grep -z -v -E '^(JARVIS_CONTEXT\.md|PROJECT_HANDOFF\.md|design-qa\.md|design-audit/|docs/|README\.md$)' \
  | xargs -0 -I{} rsync -R "{}" "$TARGET/"
cp docs/public/README.md "$TARGET/README.md"
mkdir -p "$TARGET/docs/screenshots"
cp docs/public/screenshots/*.png "$TARGET/docs/screenshots/"

# Personal data and secrets must not be in the copy. Extend PRIVATE_PATTERNS in your shell to add more.
PATTERNS="/Users/$(id -un)/|"'@gmail\.com|Second Brain/Second Brain|BEGIN [A-Z ]*PRIVATE KEY|sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|bot[0-9]{8,}:[A-Za-z0-9_-]{30,}'
[ -n "${PRIVATE_PATTERNS:-}" ] && PATTERNS="$PATTERNS|$PRIVATE_PATTERNS"
if grep -r -n -I -E "$PATTERNS" "$TARGET" --exclude-dir=.git --exclude=public-snapshot.sh; then
  echo "Personal data found above: fix it in the main repo and run again." >&2
  exit 1
fi
echo "Snapshot ready: $TARGET ($(find "$TARGET" -type f ! -path '*/.git/*' | wc -l | tr -d ' ') files)"
