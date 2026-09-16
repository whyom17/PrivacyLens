/**
 * Content-script DOM + regex PII scan. Returns boxes in capture pixels.
 * Never returns original secret strings — only categories and geometry.
 */

import type { BBox, UiElement, UiElementRole } from "../schemas/contracts";
import {
  classifyTextPii,
  findTextPiiSpans,
  methodForCategory,
  scaleCssRectToCapture,
} from "../privacy/detectCommon";
import {
  associatedLabelText,
  isHiddenFromAccessibility,
  METADATA_MATCH_SELECTOR,
  redactLabelSecrets,
  STRUCTURAL_SELECTOR,
  visibleSelectedValue,
} from "../privacy/visualContext";
import type { DetectionRegion, DomScanResult, ImageRoi } from "../vision/types";

const PII_AUTOCOMPLETE = new Set([
  "name",
  "username",
  "email",
  "tel",
  "tel-national",
  "tel-local",
  "tel-country-code",
  "current-password",
  "new-password",
  "one-time-code",
  "cc-number",
  "cc-csc",
  "cc-name",
  "street-address",
  "postal-code",
  "bday",
]);

function roleForElement(el: Element): UiElementRole {
  const tag = el.tagName.toLowerCase();
  const ariaRole = (el.getAttribute("role") || "").toLowerCase();
  if (
    tag === "button" ||
    ariaRole === "button" ||
    (tag === "input" &&
      ["submit", "button", "reset"].includes((el as HTMLInputElement).type))
  ) {
    return "button";
  }
  if (tag === "a") {
    return "link";
  }
  if (tag === "select") {
    return "select";
  }
  if (tag === "input" || tag === "textarea") {
    return "input";
  }
  if (/^h[1-6]$/.test(tag) || tag === "th" || tag === "caption" || tag === "legend") {
    return "heading";
  }
  return "other";
}

function controlText(el: Element): string {
  if (el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button")) {
    return (el.value || el.getAttribute("aria-label") || "").trim();
  }
  if (
    el instanceof HTMLButtonElement ||
    el instanceof HTMLAnchorElement ||
    el.getAttribute("role") === "button"
  ) {
    return (el.textContent || el.getAttribute("aria-label") || "").trim();
  }
  return "";
}

function safeLabel(el: Element, root: ParentNode): string {
  const tag = el.tagName.toLowerCase();
  if (
    /^h[1-6]$/.test(tag) ||
    tag === "label" ||
    tag === "legend" ||
    tag === "th" ||
    tag === "caption" ||
    tag === "nav" ||
    tag === "table" ||
    el.getAttribute("role") === "alert"
  ) {
    if (tag === "nav") {
      return "navigation";
    }
    if (tag === "table") {
      const caption = el.querySelector("caption")?.textContent?.trim();
      const headers = [...el.querySelectorAll("th")]
        .map((th) => th.textContent?.trim() || "")
        .filter(Boolean)
        .slice(0, 6)
        .join(", ");
      const raw = caption || (headers ? `table: ${headers}` : "table");
      return redactLabelSecrets(raw).slice(0, 80);
    }
    const raw = el.textContent?.trim() || tag;
    return redactLabelSecrets(raw).slice(0, 80);
  }

  const associated = associatedLabelText(el, root);
  if (el instanceof HTMLSelectElement) {
    const options = [...el.options]
      .map((opt) => opt.textContent?.trim() || "")
      .filter((text) => text.length > 0)
      .join(", ");
    const name = associated || el.getAttribute("aria-label") || el.id || el.name || "select";
    const combined = options ? `${name}: ${options}` : name;
    return redactLabelSecrets(combined).slice(0, 80);
  }

  const fromControl = controlText(el);
  const labelled =
    associated ||
    fromControl ||
    el.getAttribute("aria-label") ||
    (el as HTMLInputElement).placeholder ||
    el.getAttribute("name") ||
    el.id ||
    tag;
  return redactLabelSecrets(labelled.trim()).slice(0, 80) || "control";
}

function categoryFromInput(
  el: HTMLInputElement | HTMLTextAreaElement,
): DetectionRegion["category"] | null {
  if (el instanceof HTMLInputElement && el.type === "password") {
    return "password";
  }
  if (el instanceof HTMLInputElement && el.type === "email") {
    return "email";
  }
  if (el instanceof HTMLInputElement && el.type === "tel") {
    return "phone";
  }
  const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
  if (ac.includes("password")) {
    return "password";
  }
  if (ac === "email" || ac.endsWith(" email")) {
    return "email";
  }
  if (ac.startsWith("tel")) {
    return "phone";
  }
  if (ac === "name" || ac === "username" || ac === "cc-name") {
    return "name";
  }
  if (PII_AUTOCOMPLETE.has(ac)) {
    return "other_pii";
  }
  const idName = `${el.id} ${el.name}`.toLowerCase();
  if (/pass|secret|pwd/.test(idName)) {
    return "password";
  }
  if (/email|e-mail/.test(idName)) {
    return "email";
  }
  if (/phone|mobile|tel/.test(idName)) {
    return "phone";
  }
  if (/employee[_-]?id|emp[_-]?id|\bid\b/.test(idName)) {
    return "id";
  }
  if (/name|employee-name/.test(idName)) {
    return "name";
  }
  return null;
}

function pushDetection(
  out: DetectionRegion[],
  category: DetectionRegion["category"],
  bbox: BBox,
  source: DetectionRegion["source"],
  confidence: number,
): void {
  out.push({
    category,
    bbox,
    method: methodForCategory(category),
    confidence,
    source,
  });
}

export function scanDomForPii(): DomScanResult {
  const scanStarted = performance.now();
  const dpr = window.devicePixelRatio || 1;
  const detections: DetectionRegion[] = [];
  const elements: UiElement[] = [];
  const elementCounter = { count: 0 };

  const submitBBox = collectFromRoot(
    document.body,
    dpr,
    detections,
    elements,
    elementCounter,
  );
  const imageRois = collectImageRois(document, dpr);

  return {
    pageUrl: location.href,
    viewportCss: { width: window.innerWidth, height: window.innerHeight },
    devicePixelRatio: dpr,
    detections,
    elements,
    imageRois,
    submitBBox,
    scanMs: Math.round(performance.now() - scanStarted),
  };
}

/**
 * Geometry of visible photos/avatars for the offscreen face model.
 * Reports boxes only — never image bytes or pixel data.
 */
function collectImageRois(root: ParentNode, dpr: number): ImageRoi[] {
  const rois: ImageRoi[] = [];
  const nodes = root.querySelectorAll("img, video, canvas");
  nodes.forEach((node) => {
    const el = node as HTMLElement;
    if (el.getAttribute("aria-hidden") === "true") {
      return;
    }
    if (el.getAttribute("role") === "presentation") {
      return;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 32) {
      return;
    }
    if (
      rect.bottom < 0 ||
      rect.right < 0 ||
      rect.top > window.innerHeight ||
      rect.left > window.innerWidth
    ) {
      return;
    }
    rois.push({ bbox: scaleCssRectToCapture(rect, dpr) });
  });
  return rois;
}

function collectFromRoot(
  root: ParentNode,
  dpr: number,
  detections: DetectionRegion[],
  elements: UiElement[],
  elementCounter: { count: number },
  iframeOffset: { x: number; y: number } = { x: 0, y: 0 },
): BBox | null {
  let submitBBox: BBox | null = null;
  let currentGroup: string | undefined;

  const nodes = root.querySelectorAll(STRUCTURAL_SELECTOR);

  nodes.forEach((node) => {
    const el = node as HTMLElement;

    if (el instanceof HTMLIFrameElement) {
      try {
        const frameDoc = el.contentDocument;
        if (frameDoc && frameDoc.body) {
          const frameRect = el.getBoundingClientRect();
          const frameSubmit = collectFromRoot(
            frameDoc.body,
            dpr,
            detections,
            elements,
            elementCounter,
            {
              x: iframeOffset.x + frameRect.left,
              y: iframeOffset.y + frameRect.top,
            },
          );
          if (frameSubmit) submitBBox = frameSubmit;
        }
      } catch {
        /* Cross-origin iframe skipped safely */
      }
      return;
    }

    if (isHiddenFromAccessibility(el)) {
      return;
    }

    const rawRect = el.getBoundingClientRect();
    if (rawRect.width < 2 || rawRect.height < 2) {
      return;
    }

    const rect = {
      x: rawRect.x + iframeOffset.x,
      y: rawRect.y + iframeOffset.y,
      top: rawRect.top + iframeOffset.y,
      bottom: rawRect.bottom + iframeOffset.y,
      left: rawRect.left + iframeOffset.x,
      right: rawRect.right + iframeOffset.x,
      width: rawRect.width,
      height: rawRect.height,
    };

    const bbox = scaleCssRectToCapture(rect as DOMRect, dpr);
    const plId =
      el.getAttribute("data-pl-id") || el.id || `el-${elementCounter.count++}`;

    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
      const fromType = categoryFromInput(el);
      if (fromType) {
        pushDetection(detections, fromType, bbox, "dom", 0.95);
      } else {
        const fromText = classifyTextPii(el.value || "");
        if (fromText) {
          pushDetection(detections, fromText, bbox, "regex", 0.85);
        }
      }
    }

    const label = safeLabel(el, root);
    const role = roleForElement(el);
    const isProtectedSubmit =
      el.id === "submit-claim" ||
      plId === "submit-claim" ||
      el.id === "submit-profile" ||
      (el instanceof HTMLButtonElement && el.type === "submit") ||
      (el instanceof HTMLInputElement && el.type === "submit") ||
      (role === "button" && /\bsubmit\b/i.test(label));

    if (isProtectedSubmit) {
      submitBBox = bbox;
    }

    if (el.matches(METADATA_MATCH_SELECTOR)) {
      if (role === "heading") {
        currentGroup = plId;
      }
      const selected = visibleSelectedValue(el);
      const disabled = "disabled" in el ? Boolean((el as HTMLInputElement).disabled) : false;
      const invalid = el.getAttribute("aria-invalid") === "true";
      const forceSubmitLabel =
        el.id === "submit-claim" ||
        plId === "submit-claim" ||
        (el instanceof HTMLButtonElement && el.type === "submit") ||
        (el instanceof HTMLInputElement && el.type === "submit");
      const item: UiElement = {
        id: plId,
        role,
        label: forceSubmitLabel ? "Submit" : label,
        bbox,
      };
      if (currentGroup && role !== "heading") {
        item.group = currentGroup;
      }
      if (selected) {
        item.selected = selected;
      }
      if (disabled) {
        item.disabled = true;
      }
      if (invalid) {
        item.invalid = true;
      }
      elements.push(item);
    }

    if (el.shadowRoot) {
      const shadowSubmit = collectFromRoot(
        el.shadowRoot,
        dpr,
        detections,
        elements,
        elementCounter,
        iframeOffset,
      );
      if (shadowSubmit) submitBBox = shadowSubmit;
    }
  });

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let textNode = walker.nextNode();
  while (textNode) {
    const parent = textNode.parentElement;
    const raw = textNode.textContent || "";
    if (
      parent &&
      !parent.closest("script, style, noscript, textarea, input") &&
      raw.trim().length >= 6
    ) {
      const spans = findTextPiiSpans(raw);
      for (const span of spans) {
        let bbox: BBox | null = null;
        try {
          const range = document.createRange();
          range.setStart(textNode, span.start);
          range.setEnd(textNode, span.end);
          const rangeRect = range.getBoundingClientRect();
          if (rangeRect.width >= 2 && rangeRect.height >= 2) {
            const adjustedRect = {
              x: rangeRect.x + iframeOffset.x,
              y: rangeRect.y + iframeOffset.y,
              top: rangeRect.top + iframeOffset.y,
              bottom: rangeRect.bottom + iframeOffset.y,
              left: rangeRect.left + iframeOffset.x,
              right: rangeRect.right + iframeOffset.x,
              width: rangeRect.width,
              height: rangeRect.height,
            };
            bbox = scaleCssRectToCapture(adjustedRect as DOMRect, dpr);
          }
        } catch {
          /* fallback to node box */
        }

        if (!bbox) {
          const rect = parent.getBoundingClientRect();
          if (rect.width >= 2 && rect.height >= 2) {
            const adjustedRect = {
              x: rect.x + iframeOffset.x,
              y: rect.y + iframeOffset.y,
              top: rect.top + iframeOffset.y,
              bottom: rect.bottom + iframeOffset.y,
              left: rect.left + iframeOffset.x,
              right: rect.right + iframeOffset.x,
              width: rect.width,
              height: rect.height,
            };
            bbox = scaleCssRectToCapture(adjustedRect as DOMRect, dpr);
          }
        }

        if (bbox) {
          pushDetection(detections, span.category, bbox, "regex", 0.7);
        }
      }
    }
    textNode = walker.nextNode();
  }

  return submitBBox;
}
