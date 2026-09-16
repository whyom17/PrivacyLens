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
import { tokenManager } from "./tokenManager";
import { auditLogger } from "./auditLogger";
import { pipelineCache } from "./cache";
import { mergeVisualLayout } from "./visualLayout";

/**
 * Raw capture pass-through remains forbidden.
 * Use `buildSanitizedContext` for the hybrid vision + DOM pipeline.
 */
export function sanitizeForNetwork(_capture: LocalCapture): never {
  throw new Error(
    "Pass-through of LocalCapture is blocked. Use buildSanitizedContext after local vision + PII redaction.",
  );
}

function base64DecodedBytes(b64: string): number {
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - padding;
}

function emptyCounts(): Record<RedactionCategory, number> {
  return {
    face: 0,
    password: 0,
    secret: 0,
    email: 0,
    phone: 0,
    id: 0,
    name: 0,
    address: 0,
    payment_data: 0,
    government_id: 0,
    credential: 0,
    authentication_token: 0,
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
  return elements.map((el) => {
    const label = el.label.replace(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
      "[redacted]",
    );
    const selected = el.selected
      ? el.selected.replace(
          /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
          "[redacted]",
        )
      : undefined;
    return {
      ...el,
      label,
      ...(selected ? { selected } : {}),
    };
  });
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

  const vision = input.vision;
  const visionMs = vision.inferenceMs;
  const piiMs = Math.round(input.dom.scanMs ?? 0);

  // Check pipeline cache for duplicate captures on unchanged page state
  let fused: DetectionRegion[];
  let cacheHit = false;
  const cached = pipelineCache.get(input.dom);
  if (cached) {
    fused = cached.fusedDetections;
    cacheHit = true;
  } else {
    fused = protectSubmitControl(
      fuseDetections(
        [...vision.detections, ...input.dom.detections],
        width,
        height,
      ),
      input.dom.submitBBox,
    );
    pipelineCache.set(input.dom, fused);
  }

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
  const withLayout = mergeVisualLayout(
    input.dom.elements,
    input.vision.layoutRegions ?? [],
    input.dom.submitBBox,
    width,
    height,
  );
  const elements = stripSecretLabels(withLayout);

  // Generate or collect scoped tokens for detected sensitive fields
  const sessionId = input.dom.pageUrl; // Fallback session id if not provided
  let origin = "http://localhost";
  try {
    origin = new URL(input.dom.pageUrl).origin;
  } catch {
    /* fallback */
  }

  for (const redaction of redactions) {
    tokenManager.createToken({
      category: redaction.category,
      sessionId,
      tabId: 1,
      origin,
      fieldId: redaction.id,
    });
  }

  const tokens = tokenManager.getTokensForContext(sessionId, 1, origin);

  const serializeStarted = performance.now();
  const payload: SanitizedContextPayload = {
    image: {
      mime_type: redacted.mimeType,
      data_base64: dataUrlToBase64(redacted.dataUrl),
    },
    elements,
    redactions,
    tokens,
    page_url: input.dom.pageUrl,
    viewport: { width, height },
  };

  const payloadJson = JSON.stringify(payload);
  const payloadBytes = new TextEncoder().encode(payloadJson).length;
  const jpegBytes = base64DecodedBytes(payload.image.data_base64);
  const serializationMs = Math.round(performance.now() - serializeStarted);

  auditLogger.log(
    "redact",
    "success",
    `Sanitized view built: ${redactions.length} redactions, ${tokens.length} active scoped tokens (cacheHit=${cacheHit}, payloadBytes=${payloadBytes})`,
    { origin, sessionId },
  );

  const context = SanitizedContext.fromPayload(payload);
  const visionFaces = fused.filter(
    (d) => d.category === "face" && d.source === "vision",
  );
  const faceCount = visionFaces.length;
  const faceSource = faceCount > 0 ? ("vision" as const) : ("none" as const);
  const timings: SanitizeTimings = {
    captureMs: input.captureMs,
    visionMs,
    piiMs: Math.max(0, piiMs),
    redactionMs,
    serializationMs,
    totalMs:
      input.captureMs + Math.max(visionMs, Math.max(0, piiMs)) + redactionMs + serializationMs,
  };

  const memory = (performance as unknown as { memory?: { usedJSHeapSize?: number } }).memory;
  const heapBytes = memory?.usedJSHeapSize;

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
      cacheHit,
      payloadBytes,
      jpegBytes,
      heapBytes,
      faceCount,
      faceSource,
    },
  };
}
