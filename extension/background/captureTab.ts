import {
  CAPTURE_AND_SANITIZE,
  CAPTURE_VISIBLE_TAB,
  SCAN_DOM_PII,
  type CaptureAndSanitizeRequest,
  type CaptureAndSanitizeResponse,
  type CaptureVisibleTabRequest,
  type CaptureVisibleTabResponse,
  type OffscreenIngestResponse,
  type ScanDomPiiResponse,
} from "../utils/messages";
import { DEMO_CAPTURE_HINT, isDemoCaptureUrl } from "../utils/origin";
import {
  detectFacesOffscreen,
  ingestCaptureOffscreen,
  sanitizeHeldFrameOffscreen,
} from "./offscreenRpc";
import { rememberSanitizedPayload } from "./agentStep";
import { publishDashboard } from "./dashboardStore";
import { logLocalTelemetry } from "../telemetry";

function lastErrorMessage(): string | undefined {
  return chrome.runtime.lastError?.message;
}

function isNoReceiver(message: string): boolean {
  return message.includes("Receiving end");
}

async function ingestIntoCanvas(
  dataUrl: string,
): Promise<OffscreenIngestResponse> {
  try {
    return await ingestCaptureOffscreen(dataUrl);
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Offscreen ingest failed.";
    return { ok: false, error: { code: "offscreen_unreachable", message } };
  }
}

async function injectDemoContentScript(tabId: number): Promise<void> {
  const files = chrome.runtime.getManifest().content_scripts?.[0]?.js;
  if (!files?.length) {
    throw new Error("Manifest is missing the demo content script.");
  }
  await chrome.scripting.executeScript({
    target: { tabId },
    files,
  });
}

export async function ensureDemoContentScript(tabId: number): Promise<void> {
  await injectDemoContentScript(tabId);
}

async function requestDomScan(tabId: number): Promise<ScanDomPiiResponse> {
  const response = (await chrome.tabs.sendMessage(tabId, {
    type: SCAN_DOM_PII,
  })) as ScanDomPiiResponse | undefined;
  const err = lastErrorMessage();
  if (err) {
    throw new Error(err);
  }
  if (!response) {
    return {
      ok: false,
      error: {
        code: "content_no_response",
        message:
          "Content script did not respond. Reload the demo page and extension.",
      },
    };
  }
  return response;
}

async function scanActiveTabDom(tabId: number): Promise<ScanDomPiiResponse> {
  try {
    return await requestDomScan(tabId);
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "DOM scan message failed.";
    if (!isNoReceiver(message)) {
      return { ok: false, error: { code: "content_unreachable", message } };
    }
    try {
      await injectDemoContentScript(tabId);
      return await requestDomScan(tabId);
    } catch (retryCaught) {
      const retryMessage =
        retryCaught instanceof Error
          ? retryCaught.message
          : "Content script inject failed.";
      return {
        ok: false,
        error: {
          code: "content_unreachable",
          message: isNoReceiver(retryMessage)
            ? "Content script is not on this tab. Reload http://127.0.0.1:8080 after loading the extension, then try again."
            : retryMessage,
        },
      };
    }
  }
}

export async function captureVisibleDemoTab(): Promise<CaptureVisibleTabResponse> {
  const started = performance.now();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const queryErr = lastErrorMessage();
  if (queryErr) {
    return {
      ok: false,
      error: { code: "tab_query_failed", message: queryErr },
    };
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
    return {
      ok: false,
      error: { code: "capture_failed", message: captureErr },
    };
  }
  if (!dataUrl || !dataUrl.startsWith("data:image/")) {
    return {
      ok: false,
      error: {
        code: "capture_empty",
        message:
          "Capture returned no image. Reload the extension and try again.",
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

export async function captureAndSanitizeDemoTab(): Promise<CaptureAndSanitizeResponse> {
  const capture = await captureVisibleDemoTab();
  if (!capture.ok) {
    return capture;
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) {
    return {
      ok: false,
      error: {
        code: "no_active_tab",
        message: "No active tab after capture.",
      },
    };
  }

  // Phase 8: run the content script's DOM/regex PII scan and the offscreen
  // vision (face) inference concurrently instead of sequentially — they read
  // independent inputs (live DOM vs. the already-ingested canvas), so there
  // is no correctness reason to wait for one before starting the other.
  const [domScan, visionScan] = await Promise.all([
    scanActiveTabDom(tab.id),
    detectFacesOffscreen().catch((caught: unknown) => {
      const message =
        caught instanceof Error ? caught.message : "Vision detection failed.";
      return {
        ok: false as const,
        error: { code: "offscreen_unreachable", message },
      };
    }),
  ]);
  if (!domScan.ok) {
    return domScan;
  }
  if (!visionScan.ok) {
    return visionScan;
  }

  let sanitized;
  try {
    sanitized = await sanitizeHeldFrameOffscreen({
      type: "OFFSCREEN_SANITIZE",
      originalDataUrl: capture.previewDataUrl,
      captureMs: capture.captureMs,
      dom: domScan.scan,
      vision: visionScan.vision,
    });
  } catch (caught) {
    const message =
      caught instanceof Error
        ? caught.message
        : "Offscreen sanitizer message failed.";
    return { ok: false, error: { code: "offscreen_unreachable", message } };
  }

  if (!sanitized.ok) {
    return sanitized;
  }

  const { result, sanitizedPayload } = sanitized;
  rememberSanitizedPayload(sanitizedPayload);
  logLocalTelemetry({
    timings: result.timings,
    visionBackend: result.visionBackend,
    modelBytes: result.modelBytes,
    detectionCounts: result.detectionCounts,
    redactionCount: result.redactions.length,
    payloadBytes: result.payloadBytes,
    heapBytes: result.heapBytes,
    cacheHit: result.cacheHit,
  });
  void publishDashboard({
    detectionCounts: result.detectionCounts,
    lastTimings: result.timings,
    visionBackend: result.visionBackend,
    modelBytes: result.modelBytes,
    originalPreviewDataUrl: result.originalPreviewDataUrl,
    sanitizedPreviewDataUrl: result.sanitizedPreviewDataUrl,
    error: null,
  });
  return {
    ok: true,
    originalPreviewDataUrl: result.originalPreviewDataUrl,
    sanitizedPreviewDataUrl: result.sanitizedPreviewDataUrl,
    width: result.width,
    height: result.height,
    pageUrl: result.pageUrl,
    redactions: result.redactions,
    elements: result.elements,
    detectionCounts: result.detectionCounts,
    timings: result.timings,
    visionBackend: result.visionBackend,
    modelBytes: result.modelBytes,
    cacheHit: result.cacheHit,
    payloadBytes: result.payloadBytes,
    heapBytes: result.heapBytes,
    sanitizedPayload,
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

export function isCaptureAndSanitizeRequest(
  message: unknown,
): message is CaptureAndSanitizeRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === CAPTURE_AND_SANITIZE
  );
}
