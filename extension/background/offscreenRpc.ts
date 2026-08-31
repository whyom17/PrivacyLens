import type {
  OffscreenIngestResponse,
  OffscreenPingResponse,
  OffscreenSanitizeResponse,
} from "../utils/messages";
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
            `Offscreen document did not reply within ${timeoutMs}ms. Reload PrivacyLens on chrome://extensions.`,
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

export async function ensureOffscreenDocument(): Promise<void> {
  if (await pingOffscreen(400)) {
    return;
  }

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

  for (let attempt = 0; attempt < 40; attempt += 1) {
    if (await pingOffscreen(250)) {
      return;
    }
    await sleep(50);
  }
  throw new Error(
    "Offscreen sanitizer did not become ready. Reload PrivacyLens on chrome://extensions, then try again.",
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
