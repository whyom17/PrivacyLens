# Models

On-device weights live here (vision, PII, face). They are **not** in git.

## Download

```bash
chmod +x models/download_models.sh
./models/download_models.sh
cd extension && npm run build
```

| Asset | Approx size | Role |
|-------|-------------|------|
| `face/blaze_face_short_range.tflite` | 0.22 MB | MediaPipe BlazeFace short-range |
| `face/wasm/` | ~34 MB | MediaPipe Tasks Vision WASM runtime |

After download, `models/face/SIZE.txt` records exact byte sizes. A staged copy is written to `extension/public/models/face/` for the MV3 package.

Do not commit `.tflite`, `.onnx`, `.bin`, or `.wasm` binaries.
