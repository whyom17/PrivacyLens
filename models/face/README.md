# Face detector (MediaPipe BlazeFace)

On-device face detection for Phase 2. Pixels → boxes; blur applied in `privacy/`.

## Files (not in git)

| Path | Role |
|------|------|
| `blaze_face_short_range.tflite` | BlazeFace short-range float16 (~0.22 MB) |
| `blaze_face_full_range.tflite` | BlazeFace full-range float16 (~1.0 MB), smaller in-frame faces |
| `wasm/` | MediaPipe Tasks Vision WASM runtime (~34 MB) |
| `SIZE.txt` | Written by the download script |

Staged copy for the extension package: `extension/public/models/face/`.

## Download

```bash
./models/download_models.sh
cd extension && npm run build
```

## Runtime

- Library: `@mediapipe/tasks-vision` FaceDetector
- Prefer GPU delegate; fall back to CPU (WASM) if GPU init fails
- Loaded from `chrome.runtime.getURL("models/face/...")` in the offscreen document

## License

MediaPipe model and WASM keep Google’s MediaPipe license / notices from the upstream package.
