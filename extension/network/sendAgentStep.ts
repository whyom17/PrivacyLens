import type { SanitizedContext } from "../privacy/sanitizedContext";
import type { AgentStepResponse } from "../schemas/contracts";

export type AgentStepResult =
  | { ok: true; data: AgentStepResponse }
  | { ok: false; error: { code: string; message: string } };

/**
 * Only entry to the agent HTTP API. Callers must already hold a SanitizedContext.
 * Does not accept data URLs, ImageData, or LocalCapture. Does not POST in Phase 1.
 */
export async function sendAgentStep(
  _ctx: SanitizedContext,
): Promise<AgentStepResult> {
  return {
    ok: false,
    error: {
      code: "not_implemented",
      message: "POST /api/agent/step is not enabled until Phase 3.",
    },
  };
}
