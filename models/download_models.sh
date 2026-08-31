#!/usr/bin/env bash
# Download on-device face detector weights + WASM into models/face and
# stage a copy under extension/public/models for the MV3 package.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FACE_DIR="$ROOT/models/face"
PUBLIC_DIR="$ROOT/extension/public/models/face"
EXT_NODE="$ROOT/extension/node_modules/@mediapipe/tasks-vision"

MODEL_URL="https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
# Public-domain-style demo portrait used only on the mock portal (fictional employee).
PHOTO_URL="https://randomuser.me/api/portraits/men/75.jpg"
PHOTO_FALLBACK_URL="https://randomuser.me/api/portraits/women/65.jpg"

mkdir -p "$FACE_DIR/wasm" "$PUBLIC_DIR/wasm" "$ROOT/demo/enterprise-portal"

echo "Downloading BlazeFace short-range (~230 KB)…"
curl -fsSL "$MODEL_URL" -o "$FACE_DIR/blaze_face_short_range.tflite"

if [[ ! -d "$EXT_NODE/wasm" ]]; then
  echo "Installing @mediapipe/tasks-vision in extension/ for WASM binaries…"
  (cd "$ROOT/extension" && npm install @mediapipe/tasks-vision --save)
fi

echo "Copying MediaPipe vision WASM…"
cp -R "$EXT_NODE/wasm/." "$FACE_DIR/wasm/"

echo "Staging models into extension/public/models/face…"
rm -rf "$PUBLIC_DIR"
mkdir -p "$PUBLIC_DIR/wasm"
cp "$FACE_DIR/blaze_face_short_range.tflite" "$PUBLIC_DIR/"
cp -R "$FACE_DIR/wasm/." "$PUBLIC_DIR/wasm/"

PHOTO_OUT="$ROOT/demo/enterprise-portal/employee-photo.jpg"
if [[ ! -f "$PHOTO_OUT" ]]; then
  echo "Downloading demo employee photo…"
  if ! curl -fsSL "$PHOTO_URL" -o "$PHOTO_OUT"; then
    echo "Primary photo URL failed; trying fallback…"
    curl -fsSL "$PHOTO_FALLBACK_URL" -o "$PHOTO_OUT"
  fi
fi

MODEL_BYTES="$(wc -c < "$FACE_DIR/blaze_face_short_range.tflite" | tr -d ' ')"
WASM_BYTES="$(du -sb "$FACE_DIR/wasm" | cut -f1)"
MODEL_MB="$(awk -v b="$MODEL_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"
WASM_MB="$(awk -v b="$WASM_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"

cat > "$FACE_DIR/SIZE.txt" <<EOF
blaze_face_short_range.tflite: ${MODEL_MB} MB (${MODEL_BYTES} bytes)
wasm/: ${WASM_MB} MB (${WASM_BYTES} bytes)
EOF

echo "Done."
echo "  Model:  $FACE_DIR/blaze_face_short_range.tflite (${MODEL_MB} MB)"
echo "  WASM:   $FACE_DIR/wasm (${WASM_MB} MB)"
echo "  Public: $PUBLIC_DIR"
echo "  Photo:  $PHOTO_OUT"
echo "Rebuild the extension after download: cd extension && npm run build"
