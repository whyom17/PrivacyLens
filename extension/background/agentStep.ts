import { SanitizedContext } from "../privacy/sanitizedContext";
import { sendAgentStep } from "../network/sendAgentStep";
import {
  RUN_AGENT_STEP,
  type RunAgentStepRequest,
  type RunAgentStepResponse,
} from "../utils/messages";
import type { SanitizedContextPayload } from "../schemas/contracts";
import { publishDashboard } from "./dashboardStore";

let lastSanitized: SanitizedContext | null = null;

export function rememberSanitizedPayload(payload: SanitizedContextPayload): void {
  lastSanitized = SanitizedContext.fromPayload(payload);
}

export async function runRememberedAgentStep(
  task: string,
  stepIndex: number,
): Promise<RunAgentStepResponse> {
  if (!lastSanitized) {
    return {
      ok: false,
      error: {
        code: "no_sanitized_context",
        message:
          "Capture and redact first. The service worker has no sanitized context to send.",
      },
    };
  }
  const result = await sendAgentStep(lastSanitized, { task, stepIndex });
  if (result.ok) {
    void publishDashboard({
      task,
      lastNetworkMs: result.networkMs,
      clientRequestSha256: result.requestSha256,
      lastAction: {
        type: result.data.action.type,
        target: result.data.action.target,
        confidence: result.data.confidence,
        rationale: result.data.rationale,
      },
      error: null,
    });
    return { ok: true, data: result.data };
  }
  void publishDashboard({
    error: result.error.message,
  });
  return result;
}

export function isRunAgentStepRequest(
  message: unknown,
): message is RunAgentStepRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === RUN_AGENT_STEP &&
    "task" in message &&
    typeof (message as RunAgentStepRequest).task === "string" &&
    "stepIndex" in message &&
    typeof (message as RunAgentStepRequest).stepIndex === "number"
  );
}
