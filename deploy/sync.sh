#!/usr/bin/env bash
# Upload dist/poetry/v<N>/ to the static server, manifest last, then check the live manifest.
#
#   DEPLOY_HOST=poetry.example.com DEPLOY_USER=deploy DEPLOY_PATH=/var/www/poetry \
#   POETRY_PUBLIC_URL=https://poetry.example.com/poetry ./deploy/sync.sh
#
# Optional: DEPLOY_PORT (default 22), DEPLOY_SSH_KEY (path to a private key), DATA_VERSION
# (default: read from dist manifest), DRY_RUN=1 (rsync --dry-run, no manifest upload).
set -euo pipefail

cd "$(dirname "$0")/.."

: "${DEPLOY_HOST:?set DEPLOY_HOST}"
: "${DEPLOY_USER:?set DEPLOY_USER}"
: "${DEPLOY_PATH:?set DEPLOY_PATH (e.g. /var/www/poetry)}"
DEPLOY_PORT="${DEPLOY_PORT:-22}"

if [[ -z "${DATA_VERSION:-}" ]]; then
  DATA_VERSION="$(ls -d dist/poetry/v* 2>/dev/null | sed 's#.*/v##' | sort -n | tail -1)"
fi
SRC="dist/poetry/v${DATA_VERSION}"
[[ -f "$SRC/manifest.json" ]] || { echo "missing $SRC/manifest.json: run npm run build:data && npm run verify" >&2; exit 1; }

SSH_OPTS=(-p "$DEPLOY_PORT" -o BatchMode=yes)
[[ -n "${DEPLOY_SSH_KEY:-}" ]] && SSH_OPTS+=(-i "$DEPLOY_SSH_KEY")
RSYNC_SSH="ssh ${SSH_OPTS[*]}"
REMOTE="${DEPLOY_USER}@${DEPLOY_HOST}"
DEST="${DEPLOY_PATH%/}/v${DATA_VERSION}"
RSYNC_FLAGS=(-rlt --compress-choice=none --partial --partial-dir=.rsync-partial --chmod=D755,F644 --info=stats1)
[[ -n "${DRY_RUN:-}" ]] && RSYNC_FLAGS+=(--dry-run)

retry() {
  local n=0
  until "$@"; do
    n=$((n + 1))
    [[ $n -ge 4 ]] && return 1
    echo "retry $n/3 in $((2 ** n * 4))s..." >&2
    sleep $((2 ** n * 4))
  done
}

echo "==> uploading $SRC to $REMOTE:$DEST (data first, manifest last)"
ssh "${SSH_OPTS[@]}" "$REMOTE" "mkdir -p '$DEST'"
# Never --delete inside a published version directory: clients may be mid-download.
retry rsync "${RSYNC_FLAGS[@]}" -e "$RSYNC_SSH" --exclude manifest.json "$SRC/" "$REMOTE:$DEST/"

if [[ -n "${DRY_RUN:-}" ]]; then
  echo "dry run: manifest not uploaded"
  exit 0
fi

# Atomic manifest swap: upload to a temp name, then rename on the server.
retry rsync -t -e "$RSYNC_SSH" "$SRC/manifest.json" "$REMOTE:$DEST/manifest.json.tmp"
ssh "${SSH_OPTS[@]}" "$REMOTE" "mv -f '$DEST/manifest.json.tmp' '$DEST/manifest.json'"

if [[ -n "${POETRY_PUBLIC_URL:-}" ]]; then
  echo "==> checking ${POETRY_PUBLIC_URL%/}/v${DATA_VERSION}/"
  node deploy/check-live.mjs "${POETRY_PUBLIC_URL%/}/v${DATA_VERSION}/" "$SRC/manifest.json"
fi
echo "==> done"
