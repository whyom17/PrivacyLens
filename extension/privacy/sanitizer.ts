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
} from "../vision/types";
import { detectFaces } from "../vision/faceDetector";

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
};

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

  const piiStarted = performance.now();
  const vision = await detectFaces(input.frame);
  const visionMs = vision.inferenceMs;
  const piiMs = Math.round(performance.now() - piiStarted) - visionMs;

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

  const redacted = redactCapture(source, fused, {
    mimeType: "image/jpeg",
    quality: 0.72,
  });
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
  const timings: SanitizeTimings = {
    captureMs: input.captureMs,
    visionMs,
    piiMs: Math.max(0, piiMs),
    redactionMs,
    totalMs:
      input.captureMs + visionMs + Math.max(0, piiMs) + redactionMs,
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
