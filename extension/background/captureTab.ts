import {
  CAPTURE_VISIBLE_TAB,
  OFFSCREEN_INGEST_CAPTURE,
  type CaptureVisibleTabRequest,
  type CaptureVisibleTabResponse,
  type OffscreenIngestResponse,
} from "../utils/messages";
import { DEMO_CAPTURE_HINT, isDemoCaptureUrl } from "../utils/origin";

const OFFSCREEN_PATH = "offscreen/index.html";

function lastErrorMessage(): string | undefined {
  return chrome.runtime.lastError?.message;
}

async function ensureOffscreenDocument(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contexts.length > 0) {
    return;
  }
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: [chrome.offscreen.Reason.BLOBS],
    justification:
      "Decode the tab capture into an in-memory canvas copy. Never persist or upload the frame.",
  });
}

async function ingestIntoCanvas(
  dataUrl: string,
): Promise<OffscreenIngestResponse> {
  await ensureOffscreenDocument();
  const response = (await chrome.runtime.sendMessage({
    type: OFFSCREEN_INGEST_CAPTURE,
    dataUrl,
  })) as OffscreenIngestResponse | undefined;
  const err = lastErrorMessage();
  if (err) {
    return {
      ok: false,
      error: { code: "offscreen_unreachable", message: err },
    };
  }
  if (!response) {
    return {
      ok: false,
      error: {
        code: "offscreen_no_response",
        message: "Offscreen canvas document did not respond.",
      },
    };
  }
  return response;
}

export async function captureVisibleDemoTab(): Promise<CaptureVisibleTabResponse> {
  const started = performance.now();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const queryErr = lastErrorMessage();
  if (queryErr) {
    return { ok: false, error: { code: "tab_query_failed", message: queryErr } };
  }
  if (!tab?.id || tab.windowId === undefined) {
    return {
      ok: false,
      error: {
        code: "no_active_tab",
        message: "No active tab to capture.",
      },
    };
  }
  if (!isDemoCaptureUrl(tab.url)) {
    return {
      ok: false,
      error: {
        code: "origin_not_allowed",
        message: DEMO_CAPTURE_HINT,
      },
    };
  }

  let dataUrl: string | undefined;
  try {
    dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: "png",
    });
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Tab capture failed.";
    return { ok: false, error: { code: "capture_failed", message } };
  }
  const captureErr = lastErrorMessage();
  if (captureErr) {
    return { ok: false, error: { code: "capture_failed", message: captureErr } };
  }
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    return {
      ok: false,
      error: {
        code: "capture_empty",
        message: "Capture returned no image. Reload the extension and try again.",
      },
    };
  }

  const canvasCopy = await ingestIntoCanvas(dataUrl);
  if (!canvasCopy.ok) {
    return canvasCopy;
  }

  return {
    ok: true,
    previewDataUrl: dataUrl,
    width: canvasCopy.width,
    height: canvasCopy.height,
    captureMs: Math.round(performance.now() - started),
  };
}

export function isCaptureRequest(
  message: unknown,
): message is CaptureVisibleTabRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === CAPTURE_VISIBLE_TAB
  );
}
