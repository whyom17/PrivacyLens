/** Local-only timings. Never log page content or secret strings. */

export interface StepTimings {
  captureMs?: number;
  visionMs?: number;
  piiMs?: number;
  redactionMs?: number;
  serializationMs?: number;
  networkMs?: number;
  validationMs?: number;
  executeMs?: number;
  totalMs?: number;
}

export function emptyTimings(): StepTimings {
  return {};
}

export function formatModelSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Console + structured object for the popup. No image bytes, no PII strings. */
export function logLocalTelemetry(input: {
  timings: StepTimings;
  visionBackend: string;
  modelBytes: number;
  detectionCounts: Record<string, number>;
  redactionCount: number;
  payloadBytes?: number;
  jpegBytes?: number;
  heapBytes?: number;
  cacheHit?: boolean;
  faceCount?: number;
  faceSource?: "vision" | "none";
  networkMs?: number;
  executeMs?: number;
}): void {
  const line = {
    event: "securelens_sanitize",
    captureMs: input.timings.captureMs,
    visionMs: input.timings.visionMs,
    piiMs: input.timings.piiMs,
    redactionMs: input.timings.redactionMs,
    serializationMs: input.timings.serializationMs,
    totalMs: input.timings.totalMs,
    localPreprocessMs: input.timings.totalMs,
    networkMs: input.networkMs ?? input.timings.networkMs,
    executeMs: input.executeMs ?? input.timings.executeMs,
    visionBackend: input.visionBackend,
    modelBytes: input.modelBytes,
    modelSize: formatModelSize(input.modelBytes),
    detectionCounts: input.detectionCounts,
    redactionCount: input.redactionCount,
    payloadBytes: input.payloadBytes,
    payloadSize: input.payloadBytes ? formatModelSize(input.payloadBytes) : undefined,
    jpegBytes: input.jpegBytes,
    jpegSize: input.jpegBytes ? formatModelSize(input.jpegBytes) : undefined,
    heapBytes: input.heapBytes,
    heapSize: input.heapBytes ? formatModelSize(input.heapBytes) : undefined,
    cacheHit: input.cacheHit ?? false,
    faceCount: input.faceCount,
    faceSource: input.faceSource,
  };
  console.info("[SecureLens telemetry]", line);
}
