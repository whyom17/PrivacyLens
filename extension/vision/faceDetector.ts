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
        x: box.originX,
        y: box.originY,
        width: box.width,
        height: box.height,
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

/** Real in-browser BlazeFace inference. Fail closed on load/detect errors. */
export async function detectFaces(
  image: HTMLImageElement | HTMLCanvasElement,
): Promise<VisionFaceResult> {
  const started = performance.now();
  const { detector, backend, modelBytes } = await loadFaceDetector();
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;

  const result = detector.detect(image);
  const detections: DetectionRegion[] = [];
  for (const det of result.detections ?? []) {
    const bb = det.boundingBox;
    if (!bb) {
      continue;
    }
    const score = det.categories?.[0]?.score ?? 0.5;
    detections.push(boxToRegion(bb, score, width, height));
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
