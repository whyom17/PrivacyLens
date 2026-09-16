export const CAPTURE_VISIBLE_TAB = "CAPTURE_VISIBLE_TAB" as const;
export const CAPTURE_AND_SANITIZE = "CAPTURE_AND_SANITIZE" as const;
export const OFFSCREEN_PING = "OFFSCREEN_PING" as const;
export const OFFSCREEN_INGEST_CAPTURE = "OFFSCREEN_INGEST_CAPTURE" as const;
export const OFFSCREEN_SANITIZE = "OFFSCREEN_SANITIZE" as const;
export const OFFSCREEN_DETECT_FACES = "OFFSCREEN_DETECT_FACES" as const;
export const OFFSCREEN_WARM_MODELS = "OFFSCREEN_WARM_MODELS" as const;
export const SCAN_DOM_PII = "SCAN_DOM_PII" as const;
export const RUN_AGENT_STEP = "RUN_AGENT_STEP" as const;
export const RUN_AGENT_LOOP = "RUN_AGENT_LOOP" as const;
export const EXECUTE_ACTION = "EXECUTE_ACTION" as const;
export const HIGH_RISK_CONFIRM = "HIGH_RISK_CONFIRM" as const;
export const AGENT_LOOP_PROGRESS = "AGENT_LOOP_PROGRESS" as const;

export type AgentError = { code: string; message: string };

export type CaptureVisibleTabRequest = {
  type: typeof CAPTURE_VISIBLE_TAB;
};

export type CaptureVisibleTabResponse =
  | {
      ok: true;
      previewDataUrl: string;
      width: number;
      height: number;
      captureMs: number;
    }
  | { ok: false; error: AgentError };

export type CaptureAndSanitizeRequest = {
  type: typeof CAPTURE_AND_SANITIZE;
};

export type CaptureAndSanitizeResponse =
  | {
      ok: true;
      originalPreviewDataUrl: string;
      sanitizedPreviewDataUrl: string;
      width: number;
      height: number;
      pageUrl: string;
      redactions: import("../schemas/contracts").RedactionRegion[];
      elements: import("../schemas/contracts").UiElement[];
      detectionCounts: Record<
        import("../schemas/contracts").RedactionCategory,
        number
      >;
      timings: import("../vision/types").SanitizeTimings;
      visionBackend: "webgpu" | "wasm";
      modelBytes: number;
      cacheHit?: boolean;
      payloadBytes?: number;
      jpegBytes?: number;
      heapBytes?: number;
      faceCount: number;
      faceSource: import("../vision/types").FaceSource;
      sanitizedPayload: import("../schemas/contracts").SanitizedContextPayload;
    }
  | { ok: false; error: AgentError };

export type OffscreenPingRequest = {
  type: typeof OFFSCREEN_PING;
};

export type OffscreenPingResponse = { ok: true };

export type OffscreenIngestRequest = {
  type: typeof OFFSCREEN_INGEST_CAPTURE;
  dataUrl: string;
};

export type OffscreenIngestResponse =
  | { ok: true; width: number; height: number }
  | { ok: false; error: AgentError };

export type OffscreenSanitizeRequest = {
  type: typeof OFFSCREEN_SANITIZE;
  originalDataUrl: string;
  captureMs: number;
  dom: import("../vision/types").DomScanResult;
  /**
   * Precomputed vision result (from OFFSCREEN_DETECT_FACES), gathered by the
   * caller in parallel with the content script's DOM/regex PII scan
   * (Phase 8: parallelize vision vs DOM PII detection). Sanitize no longer
   * runs face detection itself — it only fuses + redacts.
   */
  vision: import("../vision/types").VisionFaceResult;
};

export type OffscreenSanitizeResponse =
  | {
      ok: true;
      result: import("../vision/types").SanitizeResultPayload;
      sanitizedPayload: import("../schemas/contracts").SanitizedContextPayload;
    }
  | { ok: false; error: AgentError };

export type OffscreenDetectFacesRequest = {
  type: typeof OFFSCREEN_DETECT_FACES;
  imageRois?: import("../vision/types").ImageRoi[];
};

export type OffscreenDetectFacesResponse =
  | { ok: true; vision: import("../vision/types").VisionFaceResult }
  | { ok: false; error: AgentError };

export type OffscreenWarmModelsRequest = {
  type: typeof OFFSCREEN_WARM_MODELS;
};

export type OffscreenWarmModelsResponse =
  | { ok: true; status: import("../vision/faceDetector").VisionStatus }
  | { ok: false; error: AgentError };

export type ScanDomPiiRequest = {
  type: typeof SCAN_DOM_PII;
};

export type ScanDomPiiResponse =
  | { ok: true; scan: import("../vision/types").DomScanResult }
  | { ok: false; error: AgentError };

export type RunAgentStepRequest = {
  type: typeof RUN_AGENT_STEP;
  task: string;
  stepIndex: number;
};

export type RunAgentStepResponse =
  | { ok: true; data: import("../schemas/contracts").AgentStepResponse }
  | { ok: false; error: AgentError };

export type RunAgentLoopRequest = {
  type: typeof RUN_AGENT_LOOP;
  task: string;
};

export type AgentLoopStepSummary = {
  stepIndex: number;
  actionType: import("../schemas/contracts").ActionType;
  target: string | null;
  confidence: number;
  rationale: string;
  outcome: string;
  captureMs: number;
  visionMs: number;
  networkMs: number;
  executeMs: number;
};

export type RunAgentLoopResponse =
  | {
      ok: true;
      steps: AgentLoopStepSummary[];
      doneReason: "done";
    }
  | { ok: false; error: AgentError; steps: AgentLoopStepSummary[] };

export type ExecuteActionRequest = {
  type: typeof EXECUTE_ACTION;
  action: import("../schemas/contracts").AgentAction;
};

export type ExecuteActionResponse =
  | {
      ok: true;
      outcome:
        | "clicked"
        | "typed"
        | "selected"
        | "navigated"
        | "scrolled"
        | "waited"
        | "done";
    }
  | { ok: false; error: AgentError };

export type HighRiskConfirmRequest = {
  type: typeof HIGH_RISK_CONFIRM;
};

export type HighRiskConfirmResponse =
  | { ok: true; confirmed: boolean }
  | { ok: false; error: AgentError };

export type AgentLoopProgress = {
  type: typeof AGENT_LOOP_PROGRESS;
  stepIndex: number;
  phase: "capture" | "vlm" | "confirm" | "execute" | "done" | "error";
  message: string;
};
