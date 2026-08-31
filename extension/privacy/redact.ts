import type {
  BBox,
  RedactionCategory,
  RedactionMethod,
} from "../schemas/contracts";
import type { DetectionRegion } from "../vision/types";

function blackout(ctx: CanvasRenderingContext2D, box: BBox): void {
  ctx.save();
  ctx.fillStyle = "#000000";
  ctx.fillRect(box.x, box.y, box.width, box.height);
  ctx.restore();
}

function mask(ctx: CanvasRenderingContext2D, box: BBox): void {
  ctx.save();
  ctx.fillStyle = "rgba(20, 24, 32, 0.92)";
  ctx.fillRect(box.x, box.y, box.width, box.height);
  ctx.strokeStyle = "rgba(120, 140, 170, 0.55)";
  ctx.lineWidth = 2;
  const step = 8;
  ctx.beginPath();
  for (let x = box.x; x < box.x + box.width + box.height; x += step) {
    ctx.moveTo(x, box.y);
    ctx.lineTo(x - box.height, box.y + box.height);
  }
  ctx.stroke();
  ctx.restore();
}

function blurRegion(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  box: BBox,
): void {
  const x = Math.max(0, Math.floor(box.x));
  const y = Math.max(0, Math.floor(box.y));
  const w = Math.min(canvas.width - x, Math.ceil(box.width));
  const h = Math.min(canvas.height - y, Math.ceil(box.height));
  if (w < 2 || h < 2) {
    return;
  }

  const off = document.createElement("canvas");
  off.width = w;
  off.height = h;
  const offCtx = off.getContext("2d");
  if (!offCtx) {
    blackout(ctx, box);
    return;
  }
  offCtx.drawImage(canvas, x, y, w, h, 0, 0, w, h);

  const tiny = document.createElement("canvas");
  const scale = Math.max(2, Math.floor(Math.min(w, h) / 12));
  tiny.width = Math.max(1, Math.floor(w / scale));
  tiny.height = Math.max(1, Math.floor(h / scale));
  const tinyCtx = tiny.getContext("2d");
  if (!tinyCtx) {
    blackout(ctx, box);
    return;
  }
  tinyCtx.imageSmoothingEnabled = true;
  tinyCtx.drawImage(off, 0, 0, tiny.width, tiny.height);
  offCtx.imageSmoothingEnabled = true;
  offCtx.clearRect(0, 0, w, h);
  offCtx.drawImage(tiny, 0, 0, w, h);
  ctx.drawImage(off, x, y);
}

function applyMethod(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  method: RedactionMethod,
  box: BBox,
): void {
  switch (method) {
    case "blackout":
      blackout(ctx, box);
      break;
    case "blur":
      blurRegion(ctx, canvas, box);
      break;
    case "mask":
      mask(ctx, box);
      break;
    default:
      blackout(ctx, box);
  }
}

/**
 * Paint redactions onto a copy of the capture. Does not mutate the source.
 */
export function redactCapture(
  source: HTMLCanvasElement,
  regions: DetectionRegion[],
  options?: { mimeType?: "image/jpeg" | "image/png"; quality?: number },
): {
  canvas: HTMLCanvasElement;
  dataUrl: string;
  mimeType: "image/jpeg" | "image/png";
} {
  const mimeType = options?.mimeType ?? "image/jpeg";
  const quality = options?.quality ?? 0.72;
  const canvas = document.createElement("canvas");
  canvas.width = source.width;
  canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not open 2D context for redaction.");
  }
  ctx.drawImage(source, 0, 0);

  const order: RedactionCategory[] = [
    "face",
    "name",
    "email",
    "phone",
    "id",
    "other_pii",
    "password",
  ];
  const sorted = [...regions].sort(
    (a, b) => order.indexOf(a.category) - order.indexOf(b.category),
  );
  for (const region of sorted) {
    applyMethod(ctx, canvas, region.method, region.bbox);
  }

  const dataUrl = canvas.toDataURL(mimeType, quality);
  return { canvas, dataUrl, mimeType };
}

export function dataUrlToBase64(dataUrl: string): string {
  const comma = dataUrl.indexOf(",");
  if (comma < 0) {
    throw new Error("Invalid data URL for sanitized image.");
  }
  return dataUrl.slice(comma + 1);
}
