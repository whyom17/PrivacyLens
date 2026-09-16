#!/usr/bin/env bash
# Download on-device weights + WASM into models/ and stage copies under
# extension/public/models for the MV3 package.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FACE_DIR="$ROOT/models/face"
PUBLIC_DIR="$ROOT/extension/public/models/face"
VISION_DIR="$ROOT/models/vision"
PUBLIC_VISION="$ROOT/extension/public/models/vision"
EXT_NODE="$ROOT/extension/node_modules/@mediapipe/tasks-vision"
ORT_NODE="$ROOT/extension/node_modules/onnxruntime-web"

SHORT_URL="https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite"
FULL_URL="https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite"
DET_URL="https://huggingface.co/SWHL/RapidOCR/resolve/main/PP-OCRv4/ch_PP-OCRv4_det_infer.onnx"
# Public-domain-style demo portrait used only on the mock portal (fictional employee).
PHOTO_URL="https://randomuser.me/api/portraits/men/75.jpg"
PHOTO_FALLBACK_URL="https://randomuser.me/api/portraits/women/65.jpg"

mkdir -p "$FACE_DIR/wasm" "$PUBLIC_DIR/wasm" "$ROOT/demo/enterprise-portal"

echo "Downloading BlazeFace short-range (~230 KB)…"
curl -fsSL "$SHORT_URL" -o "$FACE_DIR/blaze_face_short_range.tflite"
echo "Downloading BlazeFace full-range (~1.0 MB) for portal-sized faces…"
curl -fsSL "$FULL_URL" -o "$FACE_DIR/blaze_face_full_range.tflite"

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
cp "$FACE_DIR/blaze_face_full_range.tflite" "$PUBLIC_DIR/"
cp -R "$FACE_DIR/wasm/." "$PUBLIC_DIR/wasm/"

PHOTO_OUT="$ROOT/demo/enterprise-portal/employee-photo.jpg"
if [[ ! -f "$PHOTO_OUT" ]]; then
  echo "Downloading demo employee photo…"
  if ! curl -fsSL "$PHOTO_URL" -o "$PHOTO_OUT"; then
    echo "Primary photo URL failed; trying fallback…"
    curl -fsSL "$PHOTO_FALLBACK_URL" -o "$PHOTO_OUT"
  fi
fi

SHORT_BYTES="$(wc -c < "$FACE_DIR/blaze_face_short_range.tflite" | tr -d ' ')"
FULL_BYTES="$(wc -c < "$FACE_DIR/blaze_face_full_range.tflite" | tr -d ' ')"
WASM_BYTES="$(du -sb "$FACE_DIR/wasm" | cut -f1)"
SHORT_MB="$(awk -v b="$SHORT_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"
FULL_MB="$(awk -v b="$FULL_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"
WASM_MB="$(awk -v b="$WASM_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"

cat > "$FACE_DIR/SIZE.txt" <<EOF
blaze_face_short_range.tflite: ${SHORT_MB} MB (${SHORT_BYTES} bytes)
blaze_face_full_range.tflite: ${FULL_MB} MB (${FULL_BYTES} bytes)
wasm/: ${WASM_MB} MB (${WASM_BYTES} bytes)
EOF

if [[ ! -d "$ORT_NODE/dist" ]]; then
  echo "Installing onnxruntime-web in extension/ for WASM binaries…"
  (cd "$ROOT/extension" && npm install onnxruntime-web --save)
fi

mkdir -p "$VISION_DIR"
echo "Downloading PP-OCRv4 text detector ONNX (~4.7 MB, Apache-2.0)…"
curl -fL --retry 3 -A "SecureLens-model-download" "$DET_URL" -o "$VISION_DIR/ppocrv4_det.onnx"
DET_BYTES="$(wc -c < "$VISION_DIR/ppocrv4_det.onnx" | tr -d ' ')"
if [[ "$DET_BYTES" -lt 1000000 ]]; then
  echo "Downloaded ONNX looks too small (${DET_BYTES} bytes). Check Hugging Face access." >&2
  exit 1
fi

echo "Copying ONNX Runtime WASM (SIMD-threaded + JSEP + asyncify)…"
rm -rf "$VISION_DIR/ort"
mkdir -p "$VISION_DIR/ort"
for f in \
  ort-wasm-simd-threaded.wasm \
  ort-wasm-simd-threaded.mjs \
  ort-wasm-simd-threaded.jsep.wasm \
  ort-wasm-simd-threaded.jsep.mjs \
  ort-wasm-simd-threaded.asyncify.wasm \
  ort-wasm-simd-threaded.asyncify.mjs
do
  cp "$ORT_NODE/dist/$f" "$VISION_DIR/ort/"
done

echo "Staging screen-reading model into extension/public/models/vision…"
rm -rf "$PUBLIC_VISION"
mkdir -p "$PUBLIC_VISION/ort"
cp "$VISION_DIR/ppocrv4_det.onnx" "$PUBLIC_VISION/"
cp -R "$VISION_DIR/ort/." "$PUBLIC_VISION/ort/"

ORT_BYTES="$(du -sb "$VISION_DIR/ort" | cut -f1)"
DET_MB="$(awk -v b="$DET_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"
ORT_MB="$(awk -v b="$ORT_BYTES" 'BEGIN { printf "%.2f", b/1024/1024 }')"

cat > "$VISION_DIR/SIZE.txt" <<EOF
ppocrv4_det.onnx: ${DET_MB} MB (${DET_BYTES} bytes)
ort/: ${ORT_MB} MB (${ORT_BYTES} bytes)
name: PaddleOCR PP-OCRv4 det (DBNet), Apache-2.0
source: https://huggingface.co/SWHL/RapidOCR (ch_PP-OCRv4_det_infer.onnx)
not_a_vit: true
EOF

echo "Done."
echo "  Short:  $FACE_DIR/blaze_face_short_range.tflite (${SHORT_MB} MB)"
echo "  Full:   $FACE_DIR/blaze_face_full_range.tflite (${FULL_MB} MB)"
echo "  WASM:   $FACE_DIR/wasm (${WASM_MB} MB)"
echo "  Public: $PUBLIC_DIR"
echo "  Photo:  $PHOTO_OUT"
echo "  Det:    $VISION_DIR/ppocrv4_det.onnx (${DET_MB} MB)"
echo "  ORT:    $VISION_DIR/ort (${ORT_MB} MB)"
echo "Rebuild the extension after download: cd extension && npm run build"
