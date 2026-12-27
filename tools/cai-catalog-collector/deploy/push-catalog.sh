#!/bin/sh
# Runs on the VPS only. Pushes catalog.json to the public catalog repo on
# GitHub; CAI clients download it from there. Auth = a write deploy key
# scoped to ONLY the catalog repo, stored on the VPS, never in git/chat.
set -eu
REPO_URL="${CAI_CATALOG_REPO_URL:-git@github.com:vmbads-ai/cai-catalog.git}"
WORK="${CAI_CATALOG_WORK:-$HOME/cai-catalog-repo}"
OUT="${CAI_CATALOG_OUT:-$HOME/cai-catalog-collector/out/catalog.json}"
[ -f "$OUT" ] || { echo "no catalog at $OUT" >&2; exit 1; }
# Refuse to publish an unsigned catalog.
grep -q '"signature_alg": "ed25519"' "$OUT" || { echo "refusing unsigned catalog" >&2; exit 1; }
if [ ! -d "$WORK/.git" ]; then git clone --depth 1 "$REPO_URL" "$WORK"; fi
cd "$WORK"
git pull --ff-only
cp "$OUT" catalog.json
if git diff --quiet -- catalog.json && git ls-files --error-unmatch catalog.json >/dev/null 2>&1; then
  echo "catalog unchanged, nothing to push"; exit 0
fi
git add catalog.json
git -c user.name='CAI catalog bot' -c user.email='catalog@cai.local' \
  commit -m "catalog: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
git push origin HEAD
echo "catalog pushed"
