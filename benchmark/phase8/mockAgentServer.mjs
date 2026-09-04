import { createServer } from "node:http";

/**
 * Deterministic stand-in for `POST /api/agent/step` (server/api/main.py),
 * used only for the Phase 8 "10 consecutive short-path runs" reliability
 * check in run-short-path.mjs.
 *
 * Real VLM latency is highly variable (a few seconds to well over a minute
 * on a free-tier key — see benchmark/e2e.mjs's own comment on this) and
 * this check exists to isolate and measure the *client-side* pipeline
 * (capture -> parallel vision/DOM -> redact -> validate -> execute -> settle)
 * from that external variance, per CURSOR_WORKFLOW.md Phase 8's own targets
 * (latency + reliability of the short path). It speaks the exact wire schema
 * in server/schemas/contracts.py (AgentStepRequest / AgentStepResponse) and
 * nothing else — it does not stand in for Phase 3/7's real-VLM verification.
 *
 * Behavior: step 0 -> click `submit-claim`; any later step -> done. This
 * mirrors the real planner prompt's own short-path instruction ("When the
 * reimbursement form is ready, click submit-claim").
 */
export function startMockAgentServer(port = 8000) {
  const server = createServer((req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", service: "privacylens-mock" }));
      return;
    }
    if (req.method !== "POST" || req.url !== "/api/agent/step") {
      res.writeHead(404).end("Not found");
      return;
    }
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400).end("Bad JSON");
        return;
      }
      const stepIndex = parsed?.step_index ?? 0;
      // Never log the received image or PII metadata contents — only shape.
      console.log(
        `  [mock server] step_index=${stepIndex} elements=${parsed?.context?.elements?.length ?? 0} redactions=${parsed?.context?.redactions?.length ?? 0} image_bytes~=${Math.round(((parsed?.context?.image?.data_base64?.length ?? 0) * 3) / 4)}`,
      );
      const action =
        stepIndex === 0
          ? {
              type: "click",
              target: "submit-claim",
              value_source: null,
              value_placeholder: null,
              value: null,
            }
          : {
              type: "done",
              target: null,
              value_source: null,
              value_placeholder: null,
              value: null,
            };
      const payload = {
        action,
        confidence: 0.97,
        rationale:
          stepIndex === 0 ? "short path: submit the claim" : "task complete",
      };
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}
