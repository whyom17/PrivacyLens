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

export type DetectionSource = "vision" | "dom" | "regex";

export interface DetectionRegion {
  category: RedactionCategory;
  bbox: BBox;
  method: RedactionMethod;
  confidence: number;
  source: DetectionSource;
}

export interface DomScanResult {
  pageUrl: string;
  viewportCss: { width: number; height: number };
  devicePixelRatio: number;
  detections: DetectionRegion[];
  elements: UiElement[];
  /** Primary submit control in capture pixels; protect from over-redaction. */
  submitBBox: BBox | null;
  /** Content-script DOM/regex scan time, measured where it actually runs. */
  scanMs: number;
}

export interface VisionFaceResult {
  detections: DetectionRegion[];
  inferenceMs: number;
  backend: "webgpu" | "wasm";
  modelBytes: number;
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
  heapBytes?: number;
}
