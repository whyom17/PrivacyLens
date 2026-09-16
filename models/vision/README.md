# Vision weights

On-device **screen-reading** detector (pixels → layout boxes). Faces stay in `models/face/` (MediaPipe BlazeFace).

## File (not in git)

| Path | Role | License | Size |
|------|------|---------|------|
| `ppocrv4_det.onnx` | PaddleOCR **PP-OCRv4 det** (DBNet text-region detector). Not a ViT. | Apache-2.0 | ~4.7 MB |
| `ort/` | ONNX Runtime Web WASM / JSEP / asyncify shards | MIT (onnxruntime) | from `onnxruntime-web` |
| `SIZE.txt` | Written by the download script | | |

Staged copy for the extension package: `extension/public/models/vision/`.

This is a **text-region** model (boxes only). Recognition/OCR weights are **not** shipped — we do not read secret strings from pixels.

## Download

```bash
./models/download_models.sh
cd extension && npm run build
```

Source: [SWHL/RapidOCR](https://huggingface.co/SWHL/RapidOCR) `PP-OCRv4/ch_PP-OCRv4_det_infer.onnx`, originally [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR).

## Runtime

- Library: `onnxruntime-web` in the offscreen document
- Prefer WebGPU execution provider; fall back to WASM
- Fail closed if the `.onnx` file is missing
- Output fused as non-secret `elements[]` (`role: other`, `vis-*` ids) — never as click allowlist targets
