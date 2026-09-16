import {
  OFFSCREEN_DETECT_FACES,
  OFFSCREEN_INGEST_CAPTURE,
  OFFSCREEN_PING,
  OFFSCREEN_SANITIZE,
  OFFSCREEN_WARM_MODELS,
  type OffscreenDetectFacesRequest,
  type OffscreenDetectFacesResponse,
  type OffscreenIngestRequest,
  type OffscreenIngestResponse,
  type OffscreenPingRequest,
  type OffscreenSanitizeRequest,
  type OffscreenSanitizeResponse,
  type OffscreenWarmModelsRequest,
  type OffscreenWarmModelsResponse,
} from "../utils/messages";
import { detectFaces, warmVisionModels } from "../vision/faceDetector";
import { detectScreenLayout, warmScreenLayoutModel } from "../vision/screenReader";
import {
  OFFSCREEN_CHANNEL,
  isOffscreenEnvelope,
  type OffscreenReply,
  type OffscreenRpcRequest,
} from "../utils/offscreenChannel";

/** In-memory canvas copy of the last capture. Never written to disk or network.
 * Runs in Chrome's offscreen document or Firefox's privileged background page. */
let heldCanvas: HTMLCanvasElement | null = null;

function decodeDataUrl(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () =>
      reject(new Error("Failed to decode captured frame into an image."));
    image.src = dataUrl;
  });
}

async function copyToCanvas(
  dataUrl: string,
): Promise<{ width: number; height: number }> {
  if (!dataUrl.startsWith("data:image/")) {
    throw new Error("Offscreen ingest refused a non-image payload.");
  }
  const image = await decodeDataUrl(dataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) {
    throw new Error("Canvas 2D context is unavailable.");
  }
  context.drawImage(image, 0, 0);
  heldCanvas = canvas;
  return { width: canvas.width, height: canvas.height };
}

function isPingRequest(message: unknown): message is OffscreenPingRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_PING
  );
}

function isIngestRequest(message: unknown): message is OffscreenIngestRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_INGEST_CAPTURE
  );
}

function isSanitizeRequest(
  message: unknown,
): message is OffscreenSanitizeRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_SANITIZE
  );
}

function isDetectFacesRequest(
  message: unknown,
): message is OffscreenDetectFacesRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_DETECT_FACES
  );
}

function isWarmModelsRequest(
  message: unknown,
): message is OffscreenWarmModelsRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_WARM_MODELS
  );
}

/**
 * Runs face detection on the already-ingested capture, standalone from
 * fuse+redact. The caller (captureTab.ts) fires this concurrently with the
 * content script's DOM/regex PII scan (Phase 8 parallelization) instead of
 * waiting for the DOM scan before starting vision inference.
 */
async function runDetectFaces(
  request: OffscreenDetectFacesRequest,
): Promise<OffscreenDetectFacesResponse> {
  if (!heldCanvas) {
    return {
      ok: false,
      error: {
        code: "no_held_frame",
        message: "No in-memory capture to run vision on. Capture the tab first.",
      },
    };
  }
  try {
    const [faces, layout] = await Promise.all([
      detectFaces(heldCanvas, request.imageRois ?? []),
      detectScreenLayout(heldCanvas),
    ]);
    const vision = {
      ...faces,
      layoutRegions: layout.regions,
      inferenceMs: Math.max(faces.inferenceMs, layout.inferenceMs),
      modelBytes: faces.modelBytes + layout.modelBytes,
    };
    return { ok: true, vision };
  } catch (caught) {
    const messageText =
      caught instanceof Error ? caught.message : "Face detection failed.";
    return {
      ok: false,
      error: { code: "vision_failed", message: messageText },
    };
  }
}

async function runWarmModels(): Promise<OffscreenWarmModelsResponse> {
  try {
    const [status] = await Promise.all([
      warmVisionModels(),
      warmScreenLayoutModel(),
    ]);
    return { ok: true, status };
  } catch (caught) {
    const messageText =
      caught instanceof Error ? caught.message : "Model warm-up failed.";
    return { ok: false, error: { code: "vision_failed", message: messageText } };
  }
}

async function runSanitize(
  request: OffscreenSanitizeRequest,
): Promise<OffscreenSanitizeResponse> {
  if (!heldCanvas) {
    return {
      ok: false,
      error: {
        code: "no_held_frame",
        message: "No in-memory capture to sanitize. Capture the tab first.",
      },
    };
  }
  try {
    const { buildSanitizedContext } = await import("../privacy/sanitizer");
    const { context, result } = await buildSanitizedContext({
      originalDataUrl: request.originalDataUrl,
      frame: heldCanvas,
      dom: request.dom,
      captureMs: request.captureMs,
      vision: request.vision,
    });
    return {
      ok: true,
      result,
      sanitizedPayload: context.toPayload(),
    };
  } catch (caught) {
    const messageText =
      caught instanceof Error ? caught.message : "Sanitization failed.";
    return {
      ok: false,
      error: { code: "sanitize_failed", message: messageText },
    };
  }
}

async function handleRpc(
  message: OffscreenRpcRequest,
): Promise<
  | { ok: true }
  | OffscreenIngestResponse
  | OffscreenSanitizeResponse
  | OffscreenDetectFacesResponse
  | OffscreenWarmModelsResponse
> {
  if (isPingRequest(message)) {
    return { ok: true };
  }
  if (isWarmModelsRequest(message)) {
    return runWarmModels();
  }
  if (isDetectFacesRequest(message)) {
    return runDetectFaces(message);
  }
  if (isIngestRequest(message)) {
    try {
      const dims = await copyToCanvas(message.dataUrl);
      return { ok: true, ...dims } satisfies OffscreenIngestResponse;
    } catch (caught) {
      const messageText =
        caught instanceof Error ? caught.message : "Canvas copy failed.";
      return {
        ok: false,
        error: { code: "canvas_copy_failed", message: messageText },
      } satisfies OffscreenIngestResponse;
    }
  }
  if (isSanitizeRequest(message)) {
    return runSanitize(message);
  }
  const unexpected: never = message;
  return {
    ok: false,
    error: {
      code: "unknown_offscreen_message",
      message: `Offscreen document received an unknown message type (${String(unexpected)}).`,
    },
  };
}

const channel = new BroadcastChannel(OFFSCREEN_CHANNEL);
channel.onmessage = (event: MessageEvent<unknown>) => {
  if (!isOffscreenEnvelope(event.data)) {
    return;
  }
  const { id, payload } = event.data;
  void handleRpc(payload)
    .then((result) => {
      const reply: OffscreenReply = { id, result };
      channel.postMessage(reply);
    })
    .catch((caught: unknown) => {
      const messageText =
        caught instanceof Error ? caught.message : "Offscreen handler failed.";
      const reply: OffscreenReply = {
        id,
        result: {
          ok: false,
          error: { code: "offscreen_handler_failed", message: messageText },
        },
      };
      channel.postMessage(reply);
    });
};
