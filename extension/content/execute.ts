/**
 * Execute an allowlisted action on the demo portal DOM.
 * Typed secrets are read from the local vault or an on-page prompt — never
 * returned to the service worker.
 */

import type { AgentAction } from "../schemas/contracts";
import { isDemoCaptureUrl } from "../utils/origin";
import { readDemoVault, vaultValueForTarget } from "../actions/vault";
import { promptLocalValue } from "./pageOverlay";

export type ExecuteOutcome =
  | "clicked"
  | "typed"
  | "selected"
  | "navigated"
  | "scrolled"
  | "waited"
  | "done";

export type ExecuteResult =
  | { ok: true; outcome: ExecuteOutcome }
  | { ok: false; error: { code: string; message: string } };

function fail(
  code: string,
  message: string,
): { ok: false; error: { code: string; message: string } } {
  return { ok: false, error: { code, message } };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Idempotent-click guard (Phase 8). The agent loop can end up asking for the
 * same click twice — a retried step after a slow page settle, or the VLM
 * re-proposing the same target because its screenshot hasn't caught up with
 * the DOM yet. Re-clicking Submit (or any control) a second time is exactly
 * the kind of double-submit a demo (and a real form) must not do, so this
 * module tracks the last clicked target and short-circuits an immediate
 * repeat into a no-op success instead of clicking again.
 */
let lastClick: { plId: string; at: number } | null = null;
const IDEMPOTENT_CLICK_WINDOW_MS = 4000;

function isControlDisabled(el: HTMLElement): boolean {
  if (el instanceof HTMLButtonElement || el instanceof HTMLInputElement) {
    if (el.disabled) {
      return true;
    }
  }
  return el.getAttribute("aria-disabled") === "true";
}

/** Returns true when the click was skipped because it is already done. */
function shouldSkipIdempotentClick(el: HTMLElement, plId: string): boolean {
  if (isControlDisabled(el)) {
    return true;
  }
  const now = performance.now();
  if (
    lastClick &&
    lastClick.plId === plId &&
    now - lastClick.at < IDEMPOTENT_CLICK_WINDOW_MS
  ) {
    return true;
  }
  lastClick = { plId, at: now };
  return false;
}

export function ensurePlIds(): void {
  const nodes = document.querySelectorAll(
    "input, textarea, select, button, a[href], [data-pl-id]",
  );
  nodes.forEach((node, index) => {
    const el = node as HTMLElement;
    if (!el.getAttribute("data-pl-id")) {
      el.setAttribute("data-pl-id", el.id || `el-${index}`);
    }
  });
}

function findTarget(target: string): HTMLElement | null {
  const byPl = document.querySelector(`[data-pl-id="${CSS.escape(target)}"]`);
  if (byPl instanceof HTMLElement) {
    return byPl;
  }
  const byId = document.getElementById(target);
  return byId;
}

function safeFieldLabel(el: HTMLElement): string {
  const labelled =
    el.getAttribute("aria-label") ||
    el.getAttribute("name") ||
    el.id ||
    "this field";
  if (/password|secret|token/i.test(labelled)) {
    return "password field";
  }
  return labelled.slice(0, 40);
}

function isDemoHref(href: string): boolean {
  try {
    const url = new URL(href, window.location.href);
    return isDemoCaptureUrl(url.href);
  } catch {
    return false;
  }
}

async function scrollIntoViewIfNeeded(el: HTMLElement): Promise<void> {
  el.scrollIntoView({ block: "center", inline: "nearest" });
  await delay(80);
}

function fillControl(el: HTMLElement, value: string): boolean {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }
  return false;
}

function selectOption(el: HTMLSelectElement, value: string): boolean {
  const wanted = value.trim().toLowerCase();
  const options = [...el.options];
  const match = options.find(
    (opt) =>
      opt.value.toLowerCase() === wanted ||
      opt.textContent?.trim().toLowerCase() === wanted,
  );
  if (!match) {
    return false;
  }
  el.value = match.value;
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

type TypeResolve =
  | { ok: true; value: string | "keep" }
  | { ok: false; error: { code: string; message: string } };

async function resolveTypeValue(
  action: AgentAction,
  el: HTMLElement,
): Promise<TypeResolve> {
  const source = action.value_source;
  if (source === "existing_value") {
    return { ok: true, value: "keep" };
  }
  if (source === "local_vault") {
    if (!action.target) {
      return fail("target_required", "type actions require a target. Stopping.");
    }
    const vault = await readDemoVault();
    const fromVault = vaultValueForTarget(vault, action.target);
    if (fromVault === null) {
      return fail(
        "vault_key_missing",
        "No local vault mapping for this field. Stopping.",
      );
    }
    return { ok: true, value: fromVault };
  }
  if (source === "user_prompt") {
    const typed = await promptLocalValue(safeFieldLabel(el));
    if (typed === null) {
      return fail(
        "user_prompt_cancelled",
        "Local value prompt was cancelled. Stopping.",
      );
    }
    return { ok: true, value: typed };
  }
  return fail(
    "value_source_required",
    "type actions require a local value_source. Stopping.",
  );
}

/** Two animation frames: guarantees the browser has actually painted
 * whatever DOM mutation the action just made (click/type/select), so the
 * agent loop's next capture isn't racing a not-yet-rendered frame. Cheap
 * (usually well under 33ms) compared to the fixed delays already in
 * agentLoop.ts, and unlike a fixed delay it scales with real paint cost. */
function waitForPaint(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

export async function executeAction(action: AgentAction): Promise<ExecuteResult> {
  const result = await executeActionInner(action);
  if (result.ok && result.outcome !== "done" && result.outcome !== "waited") {
    await waitForPaint();
  }
  return result;
}

async function executeActionInner(action: AgentAction): Promise<ExecuteResult> {
  if (!isDemoCaptureUrl(window.location.href)) {
    return fail(
      "origin_not_allowed",
      "Actions only run on the demo portal origin.",
    );
  }

  ensurePlIds();

  if (action.type === "done") {
    return { ok: true, outcome: "done" };
  }

  if (action.type === "wait") {
    const raw = action.value;
    let ms = 500;
    if (raw && /^\d{2,4}$/.test(raw)) {
      ms = Math.min(3000, Math.max(100, Number(raw)));
    }
    await delay(ms);
    return { ok: true, outcome: "waited" };
  }

  if (action.type === "scroll" && !action.target) {
    window.scrollBy({ top: Math.round(window.innerHeight * 0.8), behavior: "smooth" });
    await delay(200);
    return { ok: true, outcome: "scrolled" };
  }

  if (!action.target) {
    return fail("target_required", "This action requires a target. Stopping.");
  }

  const el = findTarget(action.target);
  if (!el) {
    return fail(
      "target_missing",
      "The target element is not on this page. Stopping.",
    );
  }

  await scrollIntoViewIfNeeded(el);

  if (action.type === "scroll") {
    return { ok: true, outcome: "scrolled" };
  }

  if (action.type === "click") {
    const plId = el.getAttribute("data-pl-id") || action.target;
    if (plId && shouldSkipIdempotentClick(el, plId)) {
      return { ok: true, outcome: "clicked" };
    }
    el.click();
    return { ok: true, outcome: "clicked" };
  }

  if (action.type === "navigate") {
    const href =
      el instanceof HTMLAnchorElement
        ? el.href
        : el.getAttribute("href") || "";
    if (!href || /^(javascript|data|vbscript):/i.test(href)) {
      return fail(
        "navigate_rejected",
        "Navigate target is not a demo-portal URL. Stopping.",
      );
    }
    if (!isDemoHref(href)) {
      return fail(
        "navigate_rejected",
        "Navigate is limited to the demo portal origin. Stopping.",
      );
    }
    window.location.assign(href);
    return { ok: true, outcome: "navigated" };
  }

  if (action.type === "select") {
    if (!(el instanceof HTMLSelectElement)) {
      return fail(
        "target_not_select",
        "select target is not a <select> control. Stopping.",
      );
    }
    const option =
      action.value ||
      (action.value_source === "local_vault"
        ? vaultValueForTarget(await readDemoVault(), action.target)
        : null);
    if (!option) {
      return fail(
        "select_value_missing",
        "select needs a non-secret option from metadata or the local vault. Stopping.",
      );
    }
    if (!selectOption(el, option)) {
      return fail(
        "select_option_missing",
        "The requested option is not in this select. Stopping.",
      );
    }
    return { ok: true, outcome: "selected" };
  }

  if (action.type === "type") {
    const resolved = await resolveTypeValue(action, el);
    if (!resolved.ok) {
      return resolved;
    }
    if (resolved.value === "keep") {
      return { ok: true, outcome: "typed" };
    }
    if (!fillControl(el, resolved.value)) {
      return fail(
        "target_not_input",
        "type target is not an input or textarea. Stopping.",
      );
    }
    return { ok: true, outcome: "typed" };
  }

  return fail(
    "action_not_allowlisted",
    "This action type cannot be executed. Stopping.",
  );
}
