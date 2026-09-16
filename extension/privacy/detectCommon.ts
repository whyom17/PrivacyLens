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
  /\b(?:ISRO|EMP|EID)[-_]?[A-Z0-9]{3,8}(?:[-_]\d{2,6})?\b/gi;
const INDIAN_ID_ISH_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;
const PAN_ISH_RE = /\b[A-Z]{5}\d{4}[A-Z]\b/g;
const PASSPORT_RE = /\b[A-Z][0-9]{7,8}\b/g;
const IFSC_ISH_RE = /\b[A-Z]{4}0[A-Z0-9]{6}\b/g;
const SECRET_KEY_RE =
  /\b(?:sk-(?:proj-)?[a-zA-Z0-9_-]{20,}|ghp_[a-zA-Z0-9]{36}|ak_[a-zA-Z0-9]{20,}|bearer\s+[a-zA-Z0-9._~+/-]+=*|eyJ[a-zA-Z0-9_-]+\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)\b/gi;
const ADDRESS_RE =
  /\b\d{1,5}\s+[A-Za-z0-9\s.,#-]+(?:Street|St|Road|Rd|Avenue|Ave|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way|Postal|Pin\s*Code|Zip)\b/gi;
const NAME_PATTERN_RE =
  /\b(?:Name|Person|Employee|User|Applicant|Patient|Holder|Officer|Engineer|Doctor|Manager|Dr\.|Mr\.|Mrs\.|Ms\.)[\s:]+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)\b/gi;

const VERHOEFF_D = [
  [0,1,2,3,4,5,6,7,8,9],
  [1,2,3,4,0,6,7,8,9,5],
  [2,3,4,0,1,7,8,9,5,6],
  [3,4,0,1,2,8,9,5,6,7],
  [4,0,1,2,3,9,5,6,7,8],
  [5,9,8,7,6,0,1,2,3,4],
  [6,5,9,8,7,1,0,2,3,4],
  [7,6,5,9,8,2,1,0,3,4],
  [8,7,6,5,9,3,2,1,0,4],
  [9,8,7,6,5,4,3,2,1,0],
];
const VERHOEFF_P = [
  [0,1,2,3,4,5,6,7,8,9],
  [1,5,7,6,2,8,3,4,9,0],
  [2,6,8,9,5,3,0,1,4,7],
  [3,7,9,1,8,0,4,5,2,6],
  [4,8,0,2,9,1,5,6,7,3],
  [5,9,1,3,0,2,6,7,8,4],
  [6,0,2,4,1,3,7,8,9,5],
  [7,1,3,5,2,4,8,9,0,6],
];

export function isValidLuhn(digitsStr: string): boolean {
  const clean = digitsStr.replace(/\D/g, "");
  if (clean.length < 13 || clean.length > 19) return false;
  let sum = 0;
  let shouldDouble = false;
  for (let i = clean.length - 1; i >= 0; i--) {
    let digit = parseInt(clean.charAt(i), 10);
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function isValidVerhoeff(numStr: string): boolean {
  const clean = numStr.replace(/\D/g, "");
  if (clean.length !== 12) return false;
  let c = 0;
  const invertedArray = clean.split("").map(Number).reverse();
  for (let i = 0; i < invertedArray.length; i++) {
    c = VERHOEFF_D[c][VERHOEFF_P[i % 8][invertedArray[i]]];
  }
  return c === 0;
}

export type TextPiiSpan = {
  category: RedactionCategory;
  start: number;
  end: number;
};

function spansOverlap(a: TextPiiSpan, b: TextPiiSpan): boolean {
  return a.start < b.end && b.start < a.end;
}

function collectRegexSpans(
  text: string,
  re: RegExp,
  category: RedactionCategory,
  accept: (match: string) => boolean = () => true,
  groupIndex = 0,
): TextPiiSpan[] {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  const copy = new RegExp(re.source, flags);
  copy.lastIndex = 0;
  const spans: TextPiiSpan[] = [];
  let match: RegExpExecArray | null;
  while ((match = copy.exec(text)) !== null) {
    if (match[0].length === 0) {
      copy.lastIndex += 1;
      continue;
    }
    const piece =
      groupIndex > 0 && match[groupIndex] != null ? match[groupIndex] : match[0];
    if (!accept(piece)) {
      continue;
    }
    const start =
      groupIndex > 0 ? match.index + match[0].indexOf(piece) : match.index;
    spans.push({ category, start, end: start + piece.length });
  }
  return spans;
}

/**
 * Tight value ranges inside a text node. Higher-priority categories win on overlap
 * so we redact the secret substring, not the whole paragraph or form row.
 */
export function findTextPiiSpans(text: string): TextPiiSpan[] {
  if (!text) {
    return [];
  }
  const ranked: TextPiiSpan[] = [];
  const addAll = (candidates: TextPiiSpan[]) => {
    for (const span of candidates) {
      if (span.end <= span.start) {
        continue;
      }
      if (ranked.some((existing) => spansOverlap(existing, span))) {
        continue;
      }
      ranked.push(span);
    }
  };

  addAll(collectRegexSpans(text, SECRET_KEY_RE, "secret"));
  addAll(collectRegexSpans(text, EMAIL_RE, "email"));
  addAll(collectRegexSpans(text, ADDRESS_RE, "address"));
  addAll(collectRegexSpans(text, NAME_PATTERN_RE, "name", () => true, 1));
  addAll(
    collectRegexSpans(text, /(?:\d[ -]*){13,19}\d/g, "payment_data", (m) =>
      isValidLuhn(m),
    ),
  );
  addAll(
    collectRegexSpans(text, INDIAN_ID_ISH_RE, "government_id", (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length === 12 && isValidVerhoeff(digits);
    }),
  );
  addAll(
    collectRegexSpans(text, INDIAN_ID_ISH_RE, "id", (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length === 12 && !isValidVerhoeff(digits);
    }),
  );
  addAll(collectRegexSpans(text, PAN_ISH_RE, "government_id"));
  addAll(collectRegexSpans(text, PASSPORT_RE, "government_id"));
  addAll(collectRegexSpans(text, EMPLOYEE_ID_RE, "id"));
  addAll(collectRegexSpans(text, IFSC_ISH_RE, "id"));
  addAll(
    collectRegexSpans(text, PHONE_RE, "phone", (m) => {
      const digits = m.replace(/\D/g, "");
      return digits.length >= 10 && digits.length <= 13;
    }),
  );
  return ranked;
}

export function classifyTextPii(text: string): RedactionCategory | null {
  const trimmed = text.trim();
  if (!trimmed) {
    return null;
  }
  return findTextPiiSpans(trimmed)[0]?.category ?? null;
}

/** Drop a redaction that covers the primary action unless that action is itself PII. */
export const MAX_SUBMIT_REDACTION_IOU = 0.35;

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

/** Conservative union: merge overlapping same-category boxes with high overlap. */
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
      // Require higher IoU (0.45) to avoid merging adjacent separate inputs or text lines
      if (iou(existing.bbox, candidate.bbox) < 0.45) {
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
    // Submit control itself should not be redacted unless the redaction category is explicit secret/password
    if (region.category === "password" || region.category === "secret") {
      return true;
    }
    const overlap = iou(region.bbox, submit);
    if (overlap >= MAX_SUBMIT_REDACTION_IOU) {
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

