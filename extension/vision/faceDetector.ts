import { FaceDetector, FilesetResolver } from "@mediapipe/tasks-vision";
import { iou, methodForCategory } from "../privacy/detectCommon";
import { ext, isGeckoRuntime } from "../utils/browserApi";
import type {
  DetectionRegion,
  ImageRoi,
  VisionFaceResult,
} from "./types";

let detectorPromise: Promise<{
  detectors: FaceDetector[];
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> | null = null;

const SHORT_RANGE_PATH = "models/face/blaze_face_short_range.tflite";
const FULL_RANGE_PATH = "models/face/blaze_face_full_range.tflite";
const WASM_PATH = "models/face/wasm";

/** Upscale ROI crops so a ~64–250px photo fills BlazeFace's input. */
const ROI_TARGET_MIN = 256;
const ROI_PAD_RATIO = 0.12;
const FACE_NMS_IOU = 0.4;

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

async function createDetector(
  vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>,
  modelPath: string,
  delegate: "GPU" | "CPU",
): Promise<FaceDetector> {
  return FaceDetector.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: ext.runtime.getURL(modelPath),
      delegate,
    },
    runningMode: "IMAGE",
    minDetectionConfidence: 0.35,
  });
}

async function loadFaceDetectors(): Promise<{
  detectors: FaceDetector[];
  backend: "webgpu" | "wasm";
  modelBytes: number;
}> {
  if (!detectorPromise) {
    detectorPromise = (async () => {
      const [shortBytes, fullBytes] = await Promise.all([
        fetchModelBytes(ext.runtime.getURL(SHORT_RANGE_PATH)),
        fetchModelBytes(ext.runtime.getURL(FULL_RANGE_PATH)),
      ]);
      if (shortBytes < 1 && fullBytes < 1) {
        throw new Error(
          "Face models missing. Run ./models/download_models.sh then rebuild.",
        );
      }
      const wasmUrl = ext.runtime.getURL(WASM_PATH);
      const vision = await FilesetResolver.forVisionTasks(wasmUrl);
      const modelPaths = [
        ...(shortBytes > 0 ? [SHORT_RANGE_PATH] : []),
        ...(fullBytes > 0 ? [FULL_RANGE_PATH] : []),
      ];

      const tryDelegate = async (delegate: "GPU" | "CPU"): Promise<FaceDetector[]> => {
        const loaded: FaceDetector[] = [];
        for (const modelPath of modelPaths) {
          loaded.push(await createDetector(vision, modelPath, delegate));
        }
        if (loaded.length === 0) {
          throw new Error("No face detector backend loaded.");
        }
        return loaded;
      };

      const loadCpu = async (): Promise<{
        detectors: FaceDetector[];
        backend: "wasm";
        modelBytes: number;
      }> => {
        const detectors = await tryDelegate("CPU");
        return {
          detectors,
          backend: "wasm",
          modelBytes: shortBytes + fullBytes,
        };
      };

      // Firefox: WASM is the primary path (WebGPU is inconsistent).
      if (isGeckoRuntime()) {
        return loadCpu();
      }

      try {
        const detectors = await tryDelegate("GPU");
        return {
          detectors,
          backend: "webgpu" as const,
          modelBytes: shortBytes + fullBytes,
        };
      } catch (gpuError) {
        console.warn(
          "SecureLens: GPU face detector failed; falling back to WASM/CPU.",
          gpuError,
        );
        return loadCpu();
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
    return { source: image, scale: 1 };
  }
  ctx.drawImage(image, 0, 0, small.width, small.height);
  return { source: small, scale: width / small.width };
}

function runDetectorsOnSource(
  detectors: FaceDetector[],
  image: HTMLImageElement | HTMLCanvasElement,
): DetectionRegion[] {
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const detections: DetectionRegion[] = [];
  const scaled = downscaleForVision(image, width, height);
  for (const detector of detectors) {
    const result = detector.detect(scaled.source);
    for (const det of result.detections ?? []) {
      if (!det.boundingBox) continue;
      const score = det.categories?.[0]?.score ?? 0.5;
      detections.push(
        boxToRegion(det.boundingBox, score, width, height, scaled.scale),
      );
    }
  }
  return detections;
}

function cropRoi(
  image: HTMLImageElement | HTMLCanvasElement,
  roi: ImageRoi,
): {
  canvas: HTMLCanvasElement;
  originX: number;
  originY: number;
  sourceWidth: number;
  sourceHeight: number;
} | null {
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  const padX = roi.bbox.width * ROI_PAD_RATIO;
  const padY = roi.bbox.height * ROI_PAD_RATIO;
  const x = Math.max(0, Math.floor(roi.bbox.x - padX));
  const y = Math.max(0, Math.floor(roi.bbox.y - padY));
  const right = Math.min(width, Math.ceil(roi.bbox.x + roi.bbox.width + padX));
  const bottom = Math.min(
    height,
    Math.ceil(roi.bbox.y + roi.bbox.height + padY),
  );
  const cropW = right - x;
  const cropH = bottom - y;
  if (cropW < 16 || cropH < 16) {
    return null;
  }
  const minSide = Math.min(cropW, cropH);
  const upscale = minSide < ROI_TARGET_MIN ? ROI_TARGET_MIN / minSide : 1;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cropW * upscale));
  canvas.height = Math.max(1, Math.round(cropH * upscale));
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, x, y, cropW, cropH, 0, 0, canvas.width, canvas.height);
  return {
    canvas,
    originX: x,
    originY: y,
    sourceWidth: cropW,
    sourceHeight: cropH,
  };
}

function mapCropBoxes(
  regions: DetectionRegion[],
  crop: {
    canvas: HTMLCanvasElement;
    originX: number;
    originY: number;
    sourceWidth: number;
    sourceHeight: number;
  },
): DetectionRegion[] {
  const scaleX = crop.canvas.width / crop.sourceWidth;
  const scaleY = crop.canvas.height / crop.sourceHeight;
  return regions.map((region) => ({
    ...region,
    bbox: {
      x: crop.originX + region.bbox.x / scaleX,
      y: crop.originY + region.bbox.y / scaleY,
      width: region.bbox.width / scaleX,
      height: region.bbox.height / scaleY,
    },
  }));
}

function expandFacesToImageRois(
  faces: DetectionRegion[],
  rois: ImageRoi[],
): DetectionRegion[] {
  if (rois.length === 0) {
    return faces;
  }
  return faces.map((face) => {
    const host = rois.find((roi) => iou(face.bbox, roi.bbox) >= 0.05);
    if (!host) {
      return face;
    }
    const x1 = Math.min(face.bbox.x, host.bbox.x);
    const y1 = Math.min(face.bbox.y, host.bbox.y);
    const x2 = Math.max(face.bbox.x + face.bbox.width, host.bbox.x + host.bbox.width);
    const y2 = Math.max(
      face.bbox.y + face.bbox.height,
      host.bbox.y + host.bbox.height,
    );
    return {
      ...face,
      bbox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
    };
  });
}

function nmsFaces(regions: DetectionRegion[]): DetectionRegion[] {
  const sorted = [...regions].sort((a, b) => b.confidence - a.confidence);
  const kept: DetectionRegion[] = [];
  for (const region of sorted) {
    const overlaps = kept.some((other) => iou(region.bbox, other.bbox) >= FACE_NMS_IOU);
    if (!overlaps) {
      kept.push(region);
    }
  }
  return kept;
}

function detectOnTiles(
  detectors: FaceDetector[],
  image: HTMLImageElement | HTMLCanvasElement,
  width: number,
  height: number,
): DetectionRegion[] {
  const detections: DetectionRegion[] = [];
  const tileW = width / 2;
  const tileH = height / 2;
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 2; col++) {
      const tileCanvas = document.createElement("canvas");
      tileCanvas.width = Math.max(1, Math.round(tileW));
      tileCanvas.height = Math.max(1, Math.round(tileH));
      const ctx = tileCanvas.getContext("2d");
      if (!ctx) continue;
      ctx.drawImage(
        image,
        col * tileW,
        row * tileH,
        tileW,
        tileH,
        0,
        0,
        tileCanvas.width,
        tileCanvas.height,
      );
      const offsetX = col * tileW;
      const offsetY = row * tileH;
      for (const region of runDetectorsOnSource(detectors, tileCanvas)) {
        region.bbox.x += offsetX;
        region.bbox.y += offsetY;
        detections.push(region);
      }
    }
  }
  return detections;
}

export async function detectFaces(
  image: HTMLImageElement | HTMLCanvasElement,
  imageRois: ImageRoi[] = [],
): Promise<VisionFaceResult> {
  const started = performance.now();
  const { detectors, backend, modelBytes } = await loadFaceDetectors();
  const width =
    image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  const height =
    image instanceof HTMLImageElement ? image.naturalHeight : image.height;

  const detections: DetectionRegion[] = [];
  detections.push(...runDetectorsOnSource(detectors, image));

  for (const roi of imageRois) {
    const crop = cropRoi(image, roi);
    if (!crop) continue;
    detections.push(
      ...mapCropBoxes(runDetectorsOnSource(detectors, crop.canvas), crop),
    );
  }

  if (imageRois.length === 0) {
    detections.push(...detectOnTiles(detectors, image, width, height));
  }

  const merged = nmsFaces(detections);
  const expanded = nmsFaces(expandFacesToImageRois(merged, imageRois));
  return {
    detections: expanded,
    layoutRegions: [],
    inferenceMs: Math.round(performance.now() - started),
    backend,
    modelBytes,
    faceCount: expanded.length,
    faceSource: expanded.length > 0 ? "vision" : "none",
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
    const { backend } = await loadFaceDetectors();
    lastStatus = backend === "webgpu" ? "ready_webgpu" : "ready_wasm";
    return lastStatus;
  } catch {
    lastStatus = "error";
    return lastStatus;
  }
}
