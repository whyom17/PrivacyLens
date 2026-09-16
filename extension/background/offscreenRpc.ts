import type {
  OffscreenDetectFacesResponse,
  OffscreenIngestResponse,
  OffscreenPingResponse,
  OffscreenSanitizeResponse,
  OffscreenWarmModelsResponse,
} from "../utils/messages";
import {
  inferenceReloadHint,
  supportsOffscreenDocument,
} from "../utils/browserApi";
import {
  OFFSCREEN_CHANNEL,
  isOffscreenReply,
  type OffscreenEnvelope,
  type OffscreenRpcRequest,
} from "../utils/offscreenChannel";

const OFFSCREEN_PATH = "offscreen/index.html";

let creating: Promise<void> | null = null;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export async function callOffscreen<T>(
  payload: OffscreenRpcRequest,
  timeoutMs: number,
): Promise<T> {
  const id = crypto.randomUUID();
  const channel = new BroadcastChannel(OFFSCREEN_CHANNEL);
  try {
    return await new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `Inference host did not reply within ${timeoutMs}ms. ${inferenceReloadHint()}`,
          ),
        );
      }, timeoutMs);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (!isOffscreenReply(event.data) || event.data.id !== id) {
          return;
        }
        clearTimeout(timer);
        resolve(event.data.result as T);
      };
      const envelope: OffscreenEnvelope = { id, payload };
      channel.postMessage(envelope);
    });
  } finally {
    channel.close();
  }
}

async function pingOffscreen(timeoutMs: number): Promise<boolean> {
  try {
    const response = await callOffscreen<OffscreenPingResponse>(
      { type: "OFFSCREEN_PING" },
      timeoutMs,
    );
    return response?.ok === true;
  } catch {
    return false;
  }
}

async function ensureChromeOffscreenDocument(): Promise<void> {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contexts.length > 0) {
    await chrome.offscreen.closeDocument();
  }

  if (!creating) {
    creating = chrome.offscreen
      .createDocument({
        url: chrome.runtime.getURL(OFFSCREEN_PATH),
        reasons: [
          chrome.offscreen.Reason.BLOBS,
          chrome.offscreen.Reason.WORKERS,
        ],
        justification:
          "Hold the tab capture in canvas, run on-device face detection, and redact PII before any network use.",
      })
      .then(() => undefined)
      .finally(() => {
        creating = null;
      });
  }
  await creating;
}

/**
 * Chrome: chrome.offscreen document (DOM + WASM; SW has no canvas).
 * Firefox: the same offscreen/main.ts module is loaded in background/index.html.
 * Raw frames stay on an in-memory canvas in that privileged page — not disk.
 */
export async function ensureOffscreenDocument(): Promise<void> {
  if (await pingOffscreen(400)) {
    return;
  }

  if (supportsOffscreenDocument()) {
    await ensureChromeOffscreenDocument();
  }

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await pingOffscreen(250)) {
      return;
    }
    await sleep(50);
  }
  throw new Error(
    `Inference host did not become ready. ${inferenceReloadHint()}`,
  );
}

export async function ingestCaptureOffscreen(
  dataUrl: string,
): Promise<OffscreenIngestResponse> {
  await ensureOffscreenDocument();
  return callOffscreen<OffscreenIngestResponse>(
    { type: "OFFSCREEN_INGEST_CAPTURE", dataUrl },
    20_000,
  );
}

export async function sanitizeHeldFrameOffscreen(
  request: Extract<OffscreenRpcRequest, { type: "OFFSCREEN_SANITIZE" }>,
): Promise<OffscreenSanitizeResponse> {
  await ensureOffscreenDocument();
  return callOffscreen<OffscreenSanitizeResponse>(request, 120_000);
}

/** Runs face detection on the already-ingested capture. See runDetectFaces
 * in offscreen/main.ts — fired in parallel with the content script's DOM
 * scan by the caller (Phase 8 parallelization). */
export async function detectFacesOffscreen(
  imageRois: import("../vision/types").ImageRoi[] = [],
): Promise<OffscreenDetectFacesResponse> {
  await ensureOffscreenDocument();
  return callOffscreen<OffscreenDetectFacesResponse>(
    { type: "OFFSCREEN_DETECT_FACES", imageRois },
    30_000,
  );
}

/** Warms the vision model in the inference host so the first real
 * capture isn't a cold start. Safe to call repeatedly — the underlying
 * loader memoizes the in-flight/loaded detector. */
export async function warmModelsOffscreen(): Promise<OffscreenWarmModelsResponse> {
  await ensureOffscreenDocument();
  return callOffscreen<OffscreenWarmModelsResponse>(
    { type: "OFFSCREEN_WARM_MODELS" },
    30_000,
  );
}
