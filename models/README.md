# Models

On-device weights live here (vision, PII, face). They are **not** in git.

## Download

```bash
chmod +x models/download_models.sh
./models/download_models.sh
cd extension && npm run build
```

| Asset | Approx size | Role | License |
|-------|-------------|------|---------|
| `face/blaze_face_short_range.tflite` | 0.22 MB | MediaPipe BlazeFace short-range | MediaPipe |
| `face/blaze_face_full_range.tflite` | ~1.0 MB | MediaPipe BlazeFace full-range | MediaPipe |
| `face/wasm/` | ~34 MB | MediaPipe Tasks Vision WASM runtime | MediaPipe |
| `vision/ppocrv4_det.onnx` | ~4.7 MB | PP-OCRv4 **det** (DBNet text regions; not a ViT) | Apache-2.0 |
| `vision/ort/` | from npm | ONNX Runtime Web WASM | MIT |

After download, `models/face/SIZE.txt` and `models/vision/SIZE.txt` record exact byte sizes. Staged copies go to `extension/public/models/`.

Do not commit `.tflite`, `.onnx`, `.bin`, or `.wasm` binaries.

Do not claim “Vision Transformer / ViT” for this checkpoint — it is a DBNet text detector.
