/**
 * Local action validation. The cloud only proposes; this module allowlists
 * and fail-closes. Never logs secret strings.
 */

import type { AgentAction, ActionType, UiElement } from "../schemas/contracts";
import { ALLOWED_ACTIONS } from "./allowlist";
import { tokenManager } from "../privacy/tokenManager";
import { permissionManager } from "../privacy/permissionManager";
import { auditLogger } from "../privacy/auditLogger";

export const CONFIDENCE_THRESHOLD = 0.4;
export const MAX_AGENT_STEPS = 12;

const TARGET_ID = /^[a-zA-Z0-9_-]+$/;

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(?:\+91[\s-]?)?[6-9]\d{9}\b|\b\d{5}[\s-]?\d{5}\b/;
const EMPLOYEE_ID = /\b(?:ISRO|EMP)[-_]?[A-Z0-9]{3,}\b/i;
const PASSWORDISH = /(password|passwd|secret|api[_-]?key|token)\s*[:=]\s*\S+/i;

export type ValidateOk = { ok: true };
export type ValidateFail = { ok: false; code: string; message: string };
export type ValidateResult = ValidateOk | ValidateFail;

export function isAllowedActionType(type: string): type is ActionType {
  return (ALLOWED_ACTIONS as readonly string[]).includes(type);
}

export function looksLikeSecret(text: string | null | undefined): boolean {
  if (!text || !text.trim()) {
    return false;
  }
  const sample = text.trim();
  return (
    EMAIL.test(sample) ||
    PHONE.test(sample) ||
    EMPLOYEE_ID.test(sample) ||
    PASSWORDISH.test(sample)
  );
}

export function isHighRiskClick(
  action: AgentAction,
  elements: readonly UiElement[],
): boolean {
  if (action.type !== "click") {
    return false;
  }
  const target = action.target;
  if (target === "submit-claim") {
    return true;
  }
  const el = elements.find((item) => item.id === target);
  if (!el) {
    return false;
  }
  return el.role === "button" && /submit/i.test(el.label);
}

function fail(code: string, message: string): ValidateFail {
  return { ok: false, code, message };
}

export function validateProposedAction(
  action: AgentAction,
  confidence: number,
  elements: readonly UiElement[],
  context?: { sessionId?: string; tabId?: number; origin?: string },
): ValidateResult {
  const permResult = permissionManager.checkActionPermission(
    action,
    elements,
    context?.origin,
  );
  if (!permResult.allowed) {
    auditLogger.log(
      "validate",
      "rejected",
      `Permission denied: ${permResult.reason ?? "Policy violation"}`,
      { actionType: action.type, target: action.target ?? undefined },
    );
    return fail("permission_denied", permResult.reason ?? "Permission denied.");
  }

  if (!isAllowedActionType(action.type)) {
    auditLogger.log("validate", "rejected", `Action type not allowlisted: ${action.type}`);
    return fail(
      "action_not_allowlisted",
      "The model proposed an action type that is not allowed.",
    );
  }

  if (!Number.isFinite(confidence) || confidence < CONFIDENCE_THRESHOLD) {
    auditLogger.log("validate", "rejected", `Confidence ${confidence} below threshold ${CONFIDENCE_THRESHOLD}`);
    return fail(
      "confidence_too_low",
      "Action confidence is below the local threshold. Stopping.",
    );
  }

  if (action.target !== null && !TARGET_ID.test(action.target)) {
    return fail(
      "target_invalid",
      "Action target is not a safe element id. Stopping.",
    );
  }

  if (
    typeof action.target === "string" &&
    /javascript:|data:|vbscript:/i.test(action.target)
  ) {
    return fail("target_rejected", "Action target was rejected. Stopping.");
  }

  if (action.value && looksLikeSecret(action.value)) {
    auditLogger.log("security_alert", "rejected", "Secret string in action value blocked");
    return fail(
      "secret_value_rejected",
      "Action value looked like a secret and was dropped. Stopping.",
    );
  }

  if (action.token_id) {
    const resolvedToken = tokenManager.validateAndResolveToken(
      action.token_id,
      context?.sessionId ?? "",
      context?.tabId ?? 1,
      context?.origin ?? "http://localhost",
    );
    if (!resolvedToken) {
      auditLogger.log(
        "token_resolution",
        "rejected",
        `Token resolution failed for ${action.token_id}`,
      );
      return fail(
        "token_invalid_or_expired",
        "Action referenced an invalid, expired, replayed, or out-of-scope token. Stopping.",
      );
    }
    auditLogger.log(
      "token_resolution",
      "success",
      `Token ${action.token_id} validated successfully`,
    );
  }

  if (action.type === "type") {
    if (action.value) {
      return fail(
        "type_value_forbidden",
        "type actions must use value_source only. Stopping.",
      );
    }
    if (!action.value_source) {
      return fail(
        "type_source_required",
        "type actions require a local value_source. Stopping.",
      );
    }
    if (!action.target) {
      return fail("target_required", "type actions require a target. Stopping.");
    }
    if (action.target === "submit-claim") {
      return fail(
        "type_on_submit",
        "Cannot type into the Submit control. Stopping.",
      );
    }
  }

  if (action.type === "select" && !action.target) {
    return fail("target_required", "select actions require a target. Stopping.");
  }

  if (action.type === "click" && !action.target) {
    return fail("target_required", "click actions require a target. Stopping.");
  }

  if (action.type === "navigate" && !action.target) {
    return fail(
      "target_required",
      "navigate actions require a target link. Stopping.",
    );
  }

  const needsKnownTarget =
    action.type === "click" ||
    action.type === "type" ||
    action.type === "select" ||
    action.type === "navigate" ||
    (action.type === "scroll" && action.target !== null);

  if (needsKnownTarget) {
    if (!action.target) {
      return fail("target_required", "This action requires a target. Stopping.");
    }
    const known = elements.some((el) => el.id === action.target);
    if (!known) {
      return fail(
        "target_missing",
        "The proposed target is not in the sanitized element list. Stopping.",
      );
    }
  }

  auditLogger.log(
    "validate",
    "success",
    `Action '${action.type}' validated successfully`,
    { actionType: action.type, target: action.target ?? undefined },
  );

  return { ok: true };
}
