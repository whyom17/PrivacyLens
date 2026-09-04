import type {
  BBox,
  RedactionCategory,
  RedactionMethod,
} from "../schemas/contracts";
import type { DetectionRegion } from "../vision/types";

const EMAIL_RE =
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE =
  /(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{2,5}\)?[\s-]?)?\d{3,5}[\s-]?\d{4,6}/g;
const EMPLOYEE_ID_RE =
  /\b(?:ISRO[-_]?|EMP[-_]?|EID[-_]?)?[A-Z]{0,4}\d{3,6}(?:[-_]\d{2,6})?\b/gi;
// Aadhaar-shaped: 12 digits in 4-4-4 groups. Format-only check — this is
// NOT government checksum/Verhoeff validation, just a shape match for demo
// redaction purposes (see README "What is NOT claimed").
const INDIAN_ID_ISH_RE = /\b\d{4}\s?\d{4}\s?\d{4}\b/g;
// PAN-shaped: 5 letters, 4 digits, 1 letter (e.g. ABCDE1234F). Format-only —
// does not validate the real PAN structure's entity-type/checksum rules.
const PAN_ISH_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
// IFSC-shaped: 4 letters, a literal 0, 6 alphanumerics (e.g. SBIN0001234).
// Format-only — does not validate against a real bank/branch registry.
const IFSC_ISH_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;

export function classifyTextPii(text: string): RedactionCategory | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  if (EMAIL_RE.test(trimmed)) {
    EMAIL_RE.lastIndex = 0;
    return "email";
  }
  EMAIL_RE.lastIndex = 0;
  
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length >= 10 && PHONE_RE.test(trimmed)) {
    PHONE_RE.lastIndex = 0;
    return "phone";
  }
  PHONE_RE.lastIndex = 0;
  
  if (
    EMPLOYEE_ID_RE.test(trimmed) ||
    INDIAN_ID_ISH_RE.test(trimmed) ||
    PAN_ISH_RE.test(trimmed) ||
    IFSC_ISH_RE.test(trimmed)
  ) {
    EMPLOYEE_ID_RE.lastIndex = 0;
    INDIAN_ID_ISH_RE.lastIndex = 0;
    PAN_ISH_RE.lastIndex = 0;
    IFSC_ISH_RE.lastIndex = 0;
    return "id";
  }
  EMPLOYEE_ID_RE.lastIndex = 0;
  INDIAN_ID_ISH_RE.lastIndex = 0;
  PAN_ISH_RE.lastIndex = 0;
  IFSC_ISH_RE.lastIndex = 0;
  
  return null;
}

export function methodForCategory(
  category: RedactionCategory,
): RedactionMethod {
  switch (category) {
    case "face":
      return "blur";
    case "password":
      return "blackout";
    default:
      return "mask";
  }
}

export function clampBBox(
  box: BBox,
  width: number,
  height: number,
): BBox | null {
  const x = Math.max(0, Math.min(width, box.x));
  const y = Math.max(0, Math.min(height, box.y));
  const right = Math.max(0, Math.min(width, box.x + box.width));
  const bottom = Math.max(0, Math.min(height, box.y + box.height));
  const w = right - x;
  const h = bottom - y;
  if (w < 1 || h < 1) {
    return null;
  }
  return { x, y, width: w, height: h };
}

export function scaleCssRectToCapture(
  rect: DOMRectReadOnly,
  dpr: number,
): BBox {
  return {
    x: rect.left * dpr,
    y: rect.top * dpr,
    width: rect.width * dpr,
    height: rect.height * dpr,
  };
}

export function iou(a: BBox, b: BBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) {
    return 0;
  }
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return inter / (areaA + areaB - inter);
}

/** Conservative union: merge overlapping same-category boxes. */
export function fuseDetections(
  regions: DetectionRegion[],
  imageWidth: number,
  imageHeight: number,
): DetectionRegion[] {
  const merged: DetectionRegion[] = [];
  const sorted = [...regions].sort((a, b) => b.confidence - a.confidence);

  for (const region of sorted) {
    const clamped = clampBBox(region.bbox, imageWidth, imageHeight);
    if (!clamped) {
      continue;
    }
    const candidate: DetectionRegion = { ...region, bbox: clamped };
    let absorbed = false;
    for (let i = 0; i < merged.length; i += 1) {
      const existing = merged[i];
      if (existing.category !== candidate.category) {
        continue;
      }
      if (iou(existing.bbox, candidate.bbox) < 0.25) {
        continue;
      }
      const x1 = Math.min(existing.bbox.x, candidate.bbox.x);
      const y1 = Math.min(existing.bbox.y, candidate.bbox.y);
      const x2 = Math.max(
        existing.bbox.x + existing.bbox.width,
        candidate.bbox.x + candidate.bbox.width,
      );
      const y2 = Math.max(
        existing.bbox.y + existing.bbox.height,
        candidate.bbox.y + candidate.bbox.height,
      );
      merged[i] = {
        category: existing.category,
        method: existing.method,
        source:
          existing.source === "vision" || candidate.source === "vision"
            ? "vision"
            : existing.source,
        confidence: Math.max(existing.confidence, candidate.confidence),
        bbox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
      };
      absorbed = true;
      break;
    }
    if (!absorbed) {
      merged.push(candidate);
    }
  }
  return merged;
}

/**
 * Drop redactions that would cover the primary Submit control.
 */
export function protectSubmitControl(
  regions: DetectionRegion[],
  submit: BBox | null,
): DetectionRegion[] {
  if (!submit) {
    return regions;
  }
  return regions.filter((region) => {
    const overlap = iou(region.bbox, submit);
    if (overlap >= 0.35) {
      return false;
    }
    const coversCenter =
      region.bbox.x <= submit.x + submit.width / 2 &&
      region.bbox.x + region.bbox.width >= submit.x + submit.width / 2 &&
      region.bbox.y <= submit.y + submit.height / 2 &&
      region.bbox.y + region.bbox.height >= submit.y + submit.height / 2;
    return !coversCenter;
  });
}
