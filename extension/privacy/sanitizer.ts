import type { LocalCapture } from "../capture/localCapture";
import type {
  RedactionCategory,
  RedactionRegion,
  SanitizedContextPayload,
  UiElement,
} from "../schemas/contracts";
import { SanitizedContext } from "./sanitizedContext";
import {
  fuseDetections,
  protectSubmitControl,
} from "./detectCommon";
import { dataUrlToBase64, redactCapture } from "./redact";
import type {
  DetectionRegion,
  DomScanResult,
  SanitizeResultPayload,
  SanitizeTimings,
  VisionFaceResult,
} from "../vision/types";

/**
 * Raw capture pass-through remains forbidden.
 * Use `buildSanitizedContext` for the hybrid vision + DOM pipeline.
 */
export function sanitizeForNetwork(_capture: LocalCapture): never {
  throw new Error(
    "Pass-through of LocalCapture is blocked. Use buildSanitizedContext after local vision + PII redaction.",
  );
}

function emptyCounts(): Record<RedactionCategory, number> {
  return {
    face: 0,
    password: 0,
    email: 0,
    phone: 0,
    id: 0,
    name: 0,
    other_pii: 0,
  };
}

function toRedactionRegions(detections: DetectionRegion[]): RedactionRegion[] {
  return detections.map((d, index) => ({
    id: `r-${d.category}-${index}`,
    category: d.category,
    bbox: {
      x: Math.round(d.bbox.x),
      y: Math.round(d.bbox.y),
      width: Math.round(d.bbox.width),
      height: Math.round(d.bbox.height),
    },
    method: d.method,
  }));
}

function countByCategory(
  regions: RedactionRegion[],
): Record<RedactionCategory, number> {
  const counts = emptyCounts();
  for (const region of regions) {
    counts[region.category] += 1;
  }
  return counts;
}

function stripSecretLabels(elements: UiElement[]): UiElement[] {
  return elements.map((el) => ({
    ...el,
    label: el.label.replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted]",
    ),
  }));
}

export type SanitizePipelineInput = {
  originalDataUrl: string;
  frame: HTMLCanvasElement | HTMLImageElement;
  dom: DomScanResult;
  captureMs: number;
  /**
   * Face-detection result computed by the caller (Phase 8: run in parallel
   * with the DOM/regex PII scan instead of after it — see captureTab.ts).
   */
  vision: VisionFaceResult;
};

/**
 * Longest edge of the sanitized image actually uploaded to the server. Boxes
 * are already burned into the pixels by the time this runs, so shrinking
 * further here cannot un-redact anything — it only cuts upload bytes/latency
 * for large (e.g. hi-DPI) captures. Never applied to the local "original"
 * preview, only to the network-bound sanitized copy.
 */
const SANITIZED_MAX_DIM = 1280;
const SANITIZED_JPEG_QUALITY = 0.72;

function capToMaxDimension(
  canvas: HTMLCanvasElement,
  maxDim: number,
): HTMLCanvasElement {
  const longest = Math.max(canvas.width, canvas.height);
  if (longest <= maxDim) {
    return canvas;
  }
  const scale = maxDim / longest;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.round(canvas.width * scale));
  out.height = Math.max(1, Math.round(canvas.height * scale));
  const ctx = out.getContext("2d");
  if (!ctx) {
    return canvas;
  }
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

/**
 * Hybrid PII: vision faces + DOM/regex → fused boxes → redacted image.
 * Fail closed: throws on vision/redaction failure (caller must not send).
 */
export async function buildSanitizedContext(
  input: SanitizePipelineInput,
): Promise<{
  context: SanitizedContext;
  result: SanitizeResultPayload;
}> {
  const width =
    input.frame instanceof HTMLImageElement
      ? input.frame.naturalWidth
      : input.frame.width;
  const height =
    input.frame instanceof HTMLImageElement
      ? input.frame.naturalHeight
      : input.frame.height;

  if (width < 1 || height < 1) {
    throw new Error("Captured frame has invalid dimensions.");
  }

  // Vision (offscreen) and DOM/regex PII scan (content script) already ran
  // concurrently in the caller — see captureTab.ts. `visionMs` is the vision
  // backend's own inference time; `input.dom.scanMs` (folded into piiMs
  // below) is the content script's scan time. Because they overlapped in
  // wall-clock time, total pipeline time reflects max(vision, PII), not
  // their sum.
  const vision = input.vision;
  const visionMs = vision.inferenceMs;
  const piiMs = Math.round(input.dom.scanMs ?? 0);

  const fused = protectSubmitControl(
    fuseDetections(
      [...vision.detections, ...input.dom.detections],
      width,
      height,
    ),
    input.dom.submitBBox,
  );

  const redactionStarted = performance.now();
  const source = document.createElement("canvas");
  source.width = width;
  source.height = height;
  const sourceCtx = source.getContext("2d");
  if (!sourceCtx) {
    throw new Error("Could not create canvas for sanitizer.");
  }
  sourceCtx.drawImage(input.frame, 0, 0);

  const redactedFull = redactCapture(source, fused, {
    mimeType: "image/jpeg",
    quality: SANITIZED_JPEG_QUALITY,
  });
  // Downscale the already-redacted image for the network upload only; boxes
  // are burned in above, so this cannot weaken redaction, only shrink bytes.
  const uploadCanvas = capToMaxDimension(redactedFull.canvas, SANITIZED_MAX_DIM);
  const redacted =
    uploadCanvas === redactedFull.canvas
      ? redactedFull
      : {
          ...redactedFull,
          canvas: uploadCanvas,
          dataUrl: uploadCanvas.toDataURL(
            redactedFull.mimeType,
            SANITIZED_JPEG_QUALITY,
          ),
        };
  const redactionMs = Math.round(performance.now() - redactionStarted);

  const redactions = toRedactionRegions(fused);
  const elements = stripSecretLabels(input.dom.elements);
  const payload: SanitizedContextPayload = {
    image: {
      mime_type: redacted.mimeType,
      data_base64: dataUrlToBase64(redacted.dataUrl),
    },
    elements,
    redactions,
    page_url: input.dom.pageUrl,
    viewport: { width, height },
  };

  const context = SanitizedContext.fromPayload(payload);
  // Phase 8: vision and DOM/regex PII scanning ran concurrently (see
  // captureTab.ts), so wall-clock total uses max(vision, PII), not their sum.
  const timings: SanitizeTimings = {
    captureMs: input.captureMs,
    visionMs,
    piiMs: Math.max(0, piiMs),
    redactionMs,
    totalMs:
      input.captureMs + Math.max(visionMs, Math.max(0, piiMs)) + redactionMs,
  };

  return {
    context,
    result: {
      originalPreviewDataUrl: input.originalDataUrl,
      sanitizedPreviewDataUrl: redacted.dataUrl,
      width,
      height,
      pageUrl: input.dom.pageUrl,
      redactions,
      elements,
      detectionCounts: countByCategory(redactions),
      timings,
      visionBackend: vision.backend,
      modelBytes: vision.modelBytes,
    },
  };
}
