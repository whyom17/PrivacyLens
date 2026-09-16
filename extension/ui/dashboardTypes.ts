import type { AgentLoopStepSummary } from "../utils/messages";
import type { RedactionCategory } from "../schemas/contracts";
import type { FaceSource, SanitizeTimings } from "../vision/types";

export const DASHBOARD_STORAGE_KEY = "plDashboard";

export type LoopStatus = "idle" | "working" | "completed" | "error";

export type LastActionCard = {
  type: string;
  target: string | null;
  confidence: number;
  rationale: string;
};

export type DashboardSnapshot = {
  updatedAt: number;
  task: string;
  loopStatus: LoopStatus;
  progress: string;
  error: string | null;
  detectionCounts: Record<RedactionCategory, number> | null;
  lastTimings: SanitizeTimings | null;
  lastNetworkMs: number | null;
  lastExecuteMs: number | null;
  lastPayloadBytes: number | null;
  lastJpegBytes: number | null;
  lastHeapBytes: number | null;
  visionBackend: "webgpu" | "wasm" | null;
  modelBytes: number | null;
  originalPreviewDataUrl: string | null;
  sanitizedPreviewDataUrl: string | null;
  clientRequestSha256: string | null;
  lastAction: LastActionCard | null;
  steps: AgentLoopStepSummary[];
  faceCount: number | null;
  faceSource: FaceSource | null;
};

export function emptyDetectionCounts(): Record<RedactionCategory, number> {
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

export function defaultDashboard(): DashboardSnapshot {
  return {
    updatedAt: 0,
    task: "Submit reimbursement form",
    loopStatus: "idle",
    progress: "",
    error: null,
    detectionCounts: null,
    lastTimings: null,
    lastNetworkMs: null,
    lastExecuteMs: null,
    lastPayloadBytes: null,
    lastJpegBytes: null,
    lastHeapBytes: null,
    visionBackend: null,
    modelBytes: null,
    originalPreviewDataUrl: null,
    sanitizedPreviewDataUrl: null,
    clientRequestSha256: null,
    lastAction: null,
    steps: [],
    faceCount: null,
    faceSource: null,
  };
}
