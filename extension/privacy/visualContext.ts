/**
 * Non-secret UI metadata for visual context accuracy.
 * Labels and structure stay; secret values never go on the wire.
 * Keep helper behavior in sync with scripts/test_visual_context.mjs.
 */

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const PRIMARY_ACTION_RE =
  /\b(submit|confirm|continue|export|save profile|read more|approve)\b/i;

export const STRUCTURAL_SELECTOR =
  "input, textarea, select, button, a[href], [data-pl-id], [role='button'], h1, h2, h3, h4, h5, h6, label, legend, nav, table, caption, th, [role='alert'], [aria-live='assertive'], iframe";

export const METADATA_MATCH_SELECTOR =
  "input, textarea, select, button, a[href], [data-pl-id], [role='button'], h1, h2, h3, h4, h5, h6, label, legend, nav, table, caption, th, [role='alert'], [aria-live='assertive']";

export function redactLabelSecrets(text: string): string {
  return text.replace(EMAIL_RE, "[redacted]").replace(/\s+/g, " ").trim();
}

export function isPrimaryActionHint(id: string, label: string): boolean {
  if (
    id === "submit-claim" ||
    id === "submit-profile" ||
    id.startsWith("submit-")
  ) {
    return true;
  }
  return PRIMARY_ACTION_RE.test(label);
}

export function isHiddenFromAccessibility(el: HTMLElement): boolean {
  if (el.hidden || el.getAttribute("aria-hidden") === "true") {
    return true;
  }
  if (el.getAttribute("role") === "presentation") {
    return true;
  }
  try {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") {
      return true;
    }
  } catch {
    /* jsdom / detached */
  }
  return false;
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
}

export function associatedLabelText(el: Element, root: ParentNode): string | null {
  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => {
        const node =
          (root instanceof Document || root instanceof ShadowRoot
            ? root.getElementById(id)
            : null) ?? document.getElementById(id);
        return node?.textContent?.trim() ?? "";
      })
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.join(" ");
    }
  }
  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) {
    return aria;
  }
  if (el.id) {
    try {
      const forLabel = document.querySelector(`label[for="${cssEscape(el.id)}"]`);
      const text = forLabel?.textContent?.trim();
      if (text) {
        return text;
      }
    } catch {
      /* invalid id */
    }
  }
  const wrapping = el.closest("label");
  if (wrapping && wrapping !== el) {
    const clone = wrapping.cloneNode(true) as HTMLElement;
    clone.querySelectorAll("input, textarea, select, button").forEach((child) => {
      child.remove();
    });
    const text = clone.textContent?.trim();
    if (text) {
      return text;
    }
  }
  return null;
}

export function visibleSelectedValue(el: Element): string | undefined {
  if (el instanceof HTMLSelectElement) {
    const opt = el.selectedOptions[0];
    const text = opt?.textContent?.trim() || opt?.value || "";
    return text ? redactLabelSecrets(text).slice(0, 80) : undefined;
  }
  if (el instanceof HTMLInputElement) {
    if (el.type === "checkbox" || el.type === "radio") {
      return el.checked ? "checked" : "unchecked";
    }
  }
  return undefined;
}
