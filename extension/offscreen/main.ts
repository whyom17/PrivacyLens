import {
  OFFSCREEN_INGEST_CAPTURE,
  type OffscreenIngestRequest,
  type OffscreenIngestResponse,
} from "../utils/messages";

/** In-memory canvas copy of the last capture. Never written to disk or network. */
let heldFrame: ImageData | null = null;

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
  heldFrame = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: canvas.width, height: canvas.height };
}

function isIngestRequest(message: unknown): message is OffscreenIngestRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_INGEST_CAPTURE
  );
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!isIngestRequest(message)) {
    return;
  }
  void copyToCanvas(message.dataUrl)
    .then((dims): OffscreenIngestResponse => ({ ok: true, ...dims }))
    .then(sendResponse)
    .catch((caught: unknown) => {
      const messageText =
        caught instanceof Error ? caught.message : "Canvas copy failed.";
      const response: OffscreenIngestResponse = {
        ok: false,
        error: { code: "canvas_copy_failed", message: messageText },
      };
      sendResponse(response);
    });
  return true;
});

export function peekHeldFrameSize(): { width: number; height: number } | null {
  if (!heldFrame) {
    return null;
  }
  return { width: heldFrame.width, height: heldFrame.height };
}
