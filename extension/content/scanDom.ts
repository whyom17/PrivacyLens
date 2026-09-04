/**
 * Content-script DOM + regex PII scan. Returns boxes in capture pixels.
 * Never returns original secret strings — only categories and geometry.
 */

import type { BBox, UiElement, UiElementRole } from "../schemas/contracts";
import {
  classifyTextPii,
  methodForCategory,
  scaleCssRectToCapture,
} from "../privacy/detectCommon";
import type { DetectionRegion, DomScanResult } from "../vision/types";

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
  if (
    tag === "button" ||
    (tag === "input" && (el as HTMLInputElement).type === "submit")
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
  if (/^h[1-6]$/.test(tag)) {
    return "heading";
  }
  return "other";
}

function safeLabel(el: Element): string {
  const tag = el.tagName.toLowerCase();
  if (/^h[1-6]$/.test(tag) || tag === "label") {
    const raw = el.textContent?.trim() || tag;
    const text = raw.slice(0, 80);
    if (/password|secret|token/i.test(text)) {
      return "password field";
    }
    return text.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]");
  }
  if (el instanceof HTMLSelectElement) {
    const options = [...el.options]
      .map((opt) => opt.textContent?.trim() || "")
      .filter((text) => text.length > 0)
      .join(", ");
    const name =
      el.getAttribute("aria-label") || el.id || el.name || "select";
    const combined = options ? `${name}: ${options}` : name;
    return combined.slice(0, 80);
  }
  const labelled =
    el.getAttribute("aria-label") ||
    (el as HTMLInputElement).placeholder ||
    el.getAttribute("name") ||
    el.id ||
    el.tagName.toLowerCase();
  const text = labelled.trim().slice(0, 80);
  if (/password|secret|token/i.test(text)) {
    return "password field";
  }
  return text || "control";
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

  return {
    pageUrl: location.href,
    viewportCss: { width: window.innerWidth, height: window.innerHeight },
    devicePixelRatio: dpr,
    detections,
    elements,
    submitBBox,
    scanMs: Math.round(performance.now() - scanStarted),
  };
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

  const selector =
    "input, textarea, select, button, a[href], [data-pl-id], h1, h2, h3, h4, h5, h6, label, iframe";
  const nodes = root.querySelectorAll(selector);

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

    if (
      rect.bottom < 0 ||
      rect.right < 0 ||
      rect.top > window.innerHeight ||
      rect.left > window.innerWidth
    ) {
      return;
    }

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

    const isSubmit =
      el.id === "submit-claim" ||
      plId === "submit-claim" ||
      (el instanceof HTMLButtonElement && el.type === "submit") ||
      (el instanceof HTMLInputElement && el.type === "submit");

    if (isSubmit) {
      submitBBox = bbox;
    }

    if (
      el.matches(
        "input, textarea, select, button, a[href], [data-pl-id], h1, h2, h3, h4, h5, h6, label",
      )
    ) {
      elements.push({
        id: plId,
        role: roleForElement(el),
        label: isSubmit ? "Submit" : safeLabel(el),
        bbox,
      });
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
      const category = classifyTextPii(raw);
      if (category) {
        let bbox: BBox | null = null;
        try {
          const range = document.createRange();
          range.selectNodeContents(textNode);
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
          /* fallback */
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
          pushDetection(detections, category, bbox, "regex", 0.7);
        }
      }
    }
    textNode = walker.nextNode();
  }

  return submitBBox;
}
