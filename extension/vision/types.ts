/**
 * Internal detection types for Phase 2 fusion. Never include originalText.
 */

import type {
  BBox,
  RedactionCategory,
  RedactionMethod,
  RedactionRegion,
  UiElement,
} from "../schemas/contracts";
import type { LayoutRegion } from "./dbBoxes";

export type DetectionSource = "vision" | "dom" | "regex";

export interface DetectionRegion {
  category: RedactionCategory;
  bbox: BBox;
  method: RedactionMethod;
  confidence: number;
  source: DetectionSource;
}

/** Geometry-only crop of a visible img/video/canvas. No pixels leave the device. */
export interface ImageRoi {
  bbox: BBox;
}

export interface DomScanResult {
  pageUrl: string;
  viewportCss: { width: number; height: number };
  devicePixelRatio: number;
  detections: DetectionRegion[];
  elements: UiElement[];
  /** Visible image-like elements in capture pixels, for vision ROI crops. */
  imageRois: ImageRoi[];
  /** Primary submit control in capture pixels; protect from over-redaction. */
  submitBBox: BBox | null;
  /** Content-script DOM/regex scan time, measured where it actually runs. */
  scanMs: number;
}

export type FaceSource = "vision" | "none";

export interface VisionFaceResult {
  detections: DetectionRegion[];
  /** Pixel layout boxes from the ONNX screen reader. Not redactions. */
  layoutRegions: LayoutRegion[];
  inferenceMs: number;
  backend: "webgpu" | "wasm";
  modelBytes: number;
  faceCount: number;
  faceSource: FaceSource;
}

export interface SanitizeTimings {
  captureMs: number;
  visionMs: number;
  piiMs: number;
  redactionMs: number;
  serializationMs?: number;
  totalMs: number;
}

export interface SanitizeResultPayload {
  originalPreviewDataUrl: string;
  sanitizedPreviewDataUrl: string;
  width: number;
  height: number;
  pageUrl: string;
  redactions: RedactionRegion[];
  elements: UiElement[];
  detectionCounts: Record<RedactionCategory, number>;
  timings: SanitizeTimings;
  visionBackend: "webgpu" | "wasm";
  modelBytes: number;
  cacheHit: boolean;
  payloadBytes: number;
  /** Sanitized JPEG byte length (decoded from base64). Not process RAM. */
  jpegBytes: number;
  heapBytes?: number;
  faceCount: number;
  faceSource: FaceSource;
}
