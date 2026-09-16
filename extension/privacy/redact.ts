import type {
  BBox,
  RedactionCategory,
  RedactionMethod,
} from "../schemas/contracts";
import type { DetectionRegion } from "../vision/types";

/** Short scheme tags burned into pixels. Never original secret strings. */
export const CATEGORY_CHIP_LABELS: Record<RedactionCategory, string> = {
  face: "FACE",
  password: "PASSWORD",
  secret: "SECRET",
  email: "EMAIL",
  phone: "PHONE",
  id: "ID",
  name: "NAME",
  address: "ADDRESS",
  payment_data: "PAYMENT",
  government_id: "ID",
  credential: "CRED",
  authentication_token: "TOKEN",
  other_pii: "PII",
};

const CATEGORY_CHIP_COLORS: Record<RedactionCategory, string> = {
  face: "#6b21a8",
  password: "#7f1d1d",
  secret: "#9a3412",
  email: "#115e59",
  phone: "#1e3a8a",
  id: "#78350f",
  name: "#365314",
  address: "#1e293b",
  payment_data: "#831843",
  government_id: "#78350f",
  credential: "#9a3412",
  authentication_token: "#9a3412",
  other_pii: "#334155",
};

export function categoryChipLabel(category: RedactionCategory): string {
  return CATEGORY_CHIP_LABELS[category];
}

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
 * Paint a category chip inside the already-redacted box so the VLM can see
 * the scheme. Stays inside the box so it cannot cover Submit.
 */
function paintCategoryChip(
  ctx: CanvasRenderingContext2D,
  box: BBox,
  category: RedactionCategory,
): void {
  const label = categoryChipLabel(category);
  const chipH = Math.min(14, Math.max(9, Math.floor(box.height * 0.32)));
  if (box.width < 12 || box.height < 8 || chipH < 8) {
    return;
  }
  const fontPx = Math.max(8, chipH - 4);
  ctx.save();
  ctx.font = `bold ${fontPx}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textBaseline = "middle";
  const padX = 4;
  const textW = ctx.measureText(label).width;
  const chipW = Math.min(box.width, Math.ceil(textW + padX * 2));
  const x = box.x;
  const y = box.y;
  ctx.fillStyle = CATEGORY_CHIP_COLORS[category];
  ctx.fillRect(x, y, chipW, chipH);
  ctx.fillStyle = "#ffffff";
  ctx.fillText(label, x + padX, y + chipH / 2);
  ctx.restore();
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
  for (const region of sorted) {
    paintCategoryChip(ctx, region.bbox, region.category);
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
