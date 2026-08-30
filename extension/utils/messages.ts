export const CAPTURE_VISIBLE_TAB = "CAPTURE_VISIBLE_TAB" as const;
export const OFFSCREEN_INGEST_CAPTURE = "OFFSCREEN_INGEST_CAPTURE" as const;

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

export type OffscreenIngestRequest = {
  type: typeof OFFSCREEN_INGEST_CAPTURE;
  dataUrl: string;
};

export type OffscreenIngestResponse =
  | { ok: true; width: number; height: number }
  | { ok: false; error: AgentError };
