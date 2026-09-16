import { SanitizedContext } from "../privacy/sanitizedContext";
import type {
  AgentAction,
  AgentStepRequest,
  AgentStepResponse,
  ActionType,
  ValueSource,
} from "../schemas/contracts";
import { sha256Hex } from "../utils/sha256";

export const DEFAULT_AGENT_SERVER = "http://127.0.0.1:8000";

export type AgentStepOptions = {
  task: string;
  stepIndex?: number;
  serverOrigin?: string;
  timeoutMs?: number;
};

// Must exceed the server's own VLM_TIMEOUT_S (default 45s in server/services/settings.py)
// plus network overhead, or a legitimate slow-but-successful VLM call gets aborted
// client-side before the server ever responds.
const DEFAULT_TIMEOUT_MS = 60000;

export type AgentStepResult =
  | {
      ok: true;
      data: AgentStepResponse;
      requestSha256: string;
      networkMs: number;
    }
  | { ok: false; error: { code: string; message: string } };

const ALLOWED_TYPES: ReadonlySet<ActionType> = new Set([
  "click",
  "scroll",
  "type",
  "select",
  "navigate",
  "wait",
  "done",
]);

const ALLOWED_SOURCES: ReadonlySet<ValueSource> = new Set([
  "local_vault",
  "user_prompt",
  "existing_value",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseAction(value: unknown): AgentAction | null {
  if (!isRecord(value) || typeof value.type !== "string") {
    return null;
  }
  if (!ALLOWED_TYPES.has(value.type as ActionType)) {
    return null;
  }
  const target = value.target;
  if (target !== null && typeof target !== "string") {
    return null;
  }
  const valueSource = value.value_source;
  if (
    valueSource !== null &&
    (typeof valueSource !== "string" ||
      !ALLOWED_SOURCES.has(valueSource as ValueSource))
  ) {
    return null;
  }
  const placeholder = value.value_placeholder;
  if (placeholder !== null && typeof placeholder !== "string") {
    return null;
  }
  const actionValue = value.value;
  if (
    actionValue !== undefined &&
    actionValue !== null &&
    typeof actionValue !== "string"
  ) {
    return null;
  }
  return {
    type: value.type as ActionType,
    target: target ?? null,
    value_source: (valueSource as ValueSource | null) ?? null,
    value_placeholder: placeholder ?? null,
    value: actionValue ?? null,
  };
}

function parseAgentStepResponse(value: unknown): AgentStepResponse | null {
  if (!isRecord(value)) {
    return null;
  }
  const action = parseAction(value.action);
  if (!action) {
    return null;
  }
  if (typeof value.confidence !== "number" || typeof value.rationale !== "string") {
    return null;
  }
  return {
    action,
    confidence: value.confidence,
    rationale: value.rationale,
  };
}

function errorFromHttpBody(status: number, text: string): AgentStepResult {
  let message = `Agent server returned HTTP ${status}.`;
  try {
    const parsed: unknown = JSON.parse(text);
    if (isRecord(parsed) && typeof parsed.detail === "string") {
      message = parsed.detail;
    }
  } catch {
    if (text.trim()) {
      message = `Agent server returned HTTP ${status}.`;
    }
  }
  const code =
    status === 503
      ? "vlm_unconfigured"
      : status === 422
        ? "vlm_invalid_action"
        : "agent_http_error";
  return { ok: false, error: { code, message } };
}

/**
 * Compile-time brand is not enough: a raw `dataUrl` string or LocalCapture
 * must fail at runtime too, or a future `any` send path could leak.
 */
export function requireSanitizedContext(ctx: unknown): SanitizedContext {
  if (!(ctx instanceof SanitizedContext)) {
    throw new Error(
      "sendAgentStep only accepts SanitizedContext. Unredacted frames are refused (fail closed).",
    );
  }
  const payload = ctx.toPayload();
  if (!payload?.image?.data_base64 || !Array.isArray(payload.redactions)) {
    throw new Error("sendAgentStep refused an incomplete sanitized payload.");
  }
  return ctx;
}

/**
 * Only entry to the agent HTTP API. Callers must already hold a SanitizedContext.
 * Does not accept data URLs, ImageData, or LocalCapture.
 */
export async function sendAgentStep(
  ctx: SanitizedContext,
  options: AgentStepOptions,
): Promise<AgentStepResult> {
  const sanitized = requireSanitizedContext(ctx);
  const origin = (options.serverOrigin ?? DEFAULT_AGENT_SERVER).replace(/\/$/, "");
  const body: AgentStepRequest = {
    task: options.task,
    context: sanitized.toPayload(),
    step_index: options.stepIndex ?? 0,
  };
  const serialized = JSON.stringify(body);
  const requestSha256 = await sha256Hex(serialized);
  const networkStarted = performance.now();

  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(`${origin}/api/agent/step`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: serialized,
      signal: controller.signal,
    });
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === "AbortError") {
      return {
        ok: false,
        error: {
          code: "network_timeout",
          message: `Agent server did not respond within ${Math.round(timeoutMs / 1000)}s. Stopping (no retry with unsanitized data).`,
        },
      };
    }
    const message =
      caught instanceof Error
        ? caught.message
        : "Could not reach the SecureLens agent server.";
    return {
      ok: false,
      error: {
        code: "network_unreachable",
        message: `${message} Is the server running at ${origin}?`,
      },
    };
  } finally {
    clearTimeout(timer);
  }

  let text: string;
  try {
    text = await response.text();
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Failed to read agent response.";
    return { ok: false, error: { code: "network_read_failed", message } };
  }

  if (!response.ok) {
    return errorFromHttpBody(response.status, text);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text) as unknown;
  } catch (caught) {
    const message =
      caught instanceof Error
        ? caught.message
        : "Agent response was not JSON.";
    return { ok: false, error: { code: "invalid_json", message } };
  }

  const data = parseAgentStepResponse(parsed);
  if (!data) {
    return {
      ok: false,
      error: {
        code: "invalid_action",
        message: "Server returned an action that is not allowlisted or failed schema checks.",
      },
    };
  }
  return {
    ok: true,
    data,
    requestSha256,
    networkMs: Math.round(performance.now() - networkStarted),
  };
}
