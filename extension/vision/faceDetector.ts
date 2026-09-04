import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import { methodForCategory } from "../privacy/detectCommon";
import type { DetectionRegion, VisionFaceResult } from "./types";

let detectorPromise: Promise<{
  detector: FaceDetector;
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> | null = null;

const MODEL_PATH = "models/face/blaze_face_short_range.tflite";
const WASM_PATH = "models/face/wasm";

async function fetchModelBytes(url: string): Promise<number> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(
      `Face model missing (${response.status}). Run ./models/download_models.sh then rebuild.`,
    );
  }
  const buffer = await response.arrayBuffer();
  return buffer.byteLength;
}

async function createDetector(delegate: "GPU" | "CPU"): Promise<FaceDetector> {
  const wasmUrl = chrome.runtime.getURL(WASM_PATH);
  const vision = await FilesetResolver.forVisionTasks(wasmUrl);
  return FaceDetector.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: chrome.runtime.getURL(MODEL_PATH),
      delegate,
    },
    runningMode: "IMAGE",
    minDetectionConfidence: 0.45,
  });
}

async function loadFaceDetector(): Promise<{
  detector: FaceDetector;
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const modelBytes = await fetchModelBytes(
        chrome.runtime.getURL(MODEL_PATH),
      );
      try {
        const detector = await createDetector("GPU");
        return { detector, backend: "webgpu" as const, modelBytes };
      } catch (gpuError) {
        console.warn(
          "PrivacyLens: GPU face detector failed; falling back to WASM/CPU.",
          gpuError,
        );
        const detector = await createDetector("CPU");
        return { detector, backend: "wasm" as const, modelBytes };
      }
    })().catch((error) => {
      detectorPromise = null;
      throw error;
    });
  }
  return detectorPromise;
}

function boxToRegion(
  box: { originX: number; originY: number; width: number; height: number },
  score: number,
  imageWidth: number,
  imageHeight: number,
  // Maps a raw-pixel box from the (possibly downscaled) detector input back
  // to full-capture pixels. Normalized (0..1) boxes are resolution-independent
  // and ignore this — only the raw-pixel branch needs it.
  pixelScale = 1,
): DetectionRegion {
  const normalized =
    box.originX >= 0 &&
    box.originY >= 0 &&
    box.originX <= 1.5 &&
    box.originY <= 1.5 &&
    box.width <= 1.5 &&
    box.height <= 1.5;

  const bbox = normalized
    ? {
        x: box.originX * imageWidth,
        y: box.originY * imageHeight,
        width: box.width * imageWidth,
        height: box.height * imageHeight,
      }
    : {
        x: box.originX * pixelScale,
        y: box.originY * pixelScale,
        width: box.width * pixelScale,
        height: box.height * pixelScale,
      };

  const padX = bbox.width * 0.08;
  const padY = bbox.height * 0.1;

  return {
    category: "face",
    method: methodForCategory("face"),
    confidence: score,
    source: "vision",
    bbox: {
      x: bbox.x - padX,
      y: bbox.y - padY,
      width: bbox.width + padX * 2,
      height: bbox.height + padY * 2,
    },
  };
}

/**
 * Longest edge fed to the face detector. Screenshots (especially retina /
 * hi-DPI captures) can be 2500px+ on a side; BlazeFace's own input is a small
 * fixed square, so inference time scales mostly with the cost of resizing +
 * copying the source bitmap, not with detection accuracy. Downscaling to this
 * before detect() cuts that cost without dropping recall: a face large enough
 * to be a redaction target on a form/portal screenshot is still comfortably
 * bigger than BlazeFace's minimum detectable size at this resolution. Boxes
 * are scaled back up to full-capture pixels before they're used, so the
 * *redaction* always happens at full resolution — this only speeds up where
 * boxes come from.
 */
const VISION_MAX_DIM = 1280;

function downscaleForVision(
  image: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
): { source: HTMLImageElement | HTMLCanvasElement; scale: number } {
  const longest = Math.max(width, height);
  if (longest <= VISION_MAX_DIM) {
    return { source: image, scale: 1 };
  }
  const scale = VISION_MAX_DIM / longest;
  const small = document.createElement("canvas");
  small.width = Math.max(1, Math.round(width * scale));
  small.height = Math.max(1, Math.round(height * scale));
  const ctx = small.getContext("2d");
  if (!ctx) {
    // Fail safe to full-res detection rather than skipping vision.
    return { source: image, scale: 1 };
  }
  ctx.drawImage(image, 0, 0, small.width, small.height);
  // Scale factor to map a box detected on `small` back to full-res pixels.
  return { source: small, scale: width / small.width };
}

export async function detectFaces(
  image: HTMLImageElement | HTMLCanvasElement,
): Promise<VisionFaceResult> {
  const started = performance.now();
  const { detector, backend, modelBytes } = await loadFaceDetector();
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;

  const detections: DetectionRegion[] = [];

  // 1. Detect on full image
  const full = downscaleForVision(image, width, height);
  const resultFull = detector.detect(full.source);
  for (const det of resultFull.detections ?? []) {
    if (!det.boundingBox) continue;
    const score = det.categories?.[0]?.score ?? 0.5;
    detections.push(boxToRegion(det.boundingBox, score, width, height, full.scale));
  }

  // 2. Detect on 2x2 tiles to catch smaller faces
  const tileW = width / 2;
  const tileH = height / 2;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const tileCanvas = document.createElement("canvas");
      tileCanvas.width = tileW;
      tileCanvas.height = tileH;
      const ctx = tileCanvas.getContext("2d");
      if (!ctx) continue;
      
      ctx.drawImage(
        image, 
        col * tileW, row * tileH, tileW, tileH, 
        0, 0, tileW, tileH
      );
      
      const offsetX = col * tileW;
      const offsetY = row * tileH;
      const tileScale = downscaleForVision(tileCanvas, tileW, tileH);
      const resultTile = detector.detect(tileScale.source);
      
      for (const det of resultTile.detections ?? []) {
        if (!det.boundingBox) continue;
        const score = det.categories?.[0]?.score ?? 0.5;
        const region = boxToRegion(det.boundingBox, score, tileW, tileH, tileScale.scale);
        region.bbox.x += offsetX;
        region.bbox.y += offsetY;
        detections.push(region);
      }
    }
  }

  return {
    detections,
    inferenceMs: Math.round(performance.now() - started),
    backend,
    modelBytes,
  };
}

export type VisionStatus =
  | "not_loaded"
  | "loading"
  | "ready_webgpu"
  | "ready_wasm"
  | "error";

let lastStatus: VisionStatus = "not_loaded";

export function visionStatus(): VisionStatus {
  return lastStatus;
}

export async function warmVisionModels(): Promise<VisionStatus> {
  lastStatus = "loading";
  try {
    const { backend } = await loadFaceDetector();
    lastStatus = backend === "webgpu" ? "ready_webgpu" : "ready_wasm";
    return lastStatus;
  } catch {
    lastStatus = "error";
    return lastStatus;
  }
}
