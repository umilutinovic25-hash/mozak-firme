#!/bin/sh
# Builds mozak-firme:latest from this repo plus DocuMind's app/ (reused as a library, not copied into git).
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
DOCUMIND=${DOCUMIND:-$ROOT/../documind}
[ -d "$DOCUMIND/app" ] || { echo "DocuMind nije nađen u $DOCUMIND (postavi DOCUMIND=...)"; exit 1; }
CTX=$(mktemp -d)
trap 'rm -rf "$CTX"' EXIT
cp -R "$ROOT/brain" "$ROOT/web" "$ROOT/scripts" "$ROOT/corpus" "$ROOT/requirements.txt" "$ROOT/Dockerfile" "$CTX/"
rm -rf "$CTX/corpus/originali"
mkdir -p "$CTX/documind" && cp -R "$DOCUMIND/app" "$CTX/documind/app"
find "$CTX" -name __pycache__ -prune -exec rm -rf {} +
VERSION=$(date +%Y.%m.%d)
docker build -t mozak-firme:"$VERSION" -t mozak-firme:latest "$CTX"
echo "Image: mozak-firme:$VERSION (compose uses MOZAK_IMAGE, default mozak-firme:latest)"
