import { captureAndSanitizeDemoTab, ensureDemoContentScript } from "./captureTab";
import { sendAgentStep } from "../network/sendAgentStep";
import { logLocalTelemetry } from "../telemetry";
import { SanitizedContext } from "../privacy/sanitizedContext";
import {
  isHighRiskClick,
  MAX_AGENT_STEPS,
  validateProposedAction,
} from "../actions/validate";
import {
  AGENT_LOOP_PROGRESS,
  EXECUTE_ACTION,
  HIGH_RISK_CONFIRM,
  RUN_AGENT_LOOP,
  type AgentLoopStepSummary,
  type ExecuteActionResponse,
  type HighRiskConfirmResponse,
  type RunAgentLoopRequest,
  type RunAgentLoopResponse,
} from "../utils/messages";
import type { AgentAction } from "../schemas/contracts";
import { publishDashboard } from "./dashboardStore";
import { ext, lastErrorMessage } from "../utils/browserApi";

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isNoReceiver(message: string): boolean {
  return message.includes("Receiving end");
}

function broadcastProgress(
  stepIndex: number,
  phase: "capture" | "vlm" | "confirm" | "execute" | "done" | "error",
  message: string,
): void {
  const progress = ext.runtime.sendMessage({
    type: AGENT_LOOP_PROGRESS,
    stepIndex,
    phase,
    message,
  }) as Promise<unknown> | void;
  if (progress && typeof progress.then === "function") {
    void progress.catch(() => undefined);
  }
}

async function waitTabComplete(tabId: number, timeoutMs: number): Promise<void> {
  const tab = await ext.tabs.get(tabId);
  if (tab.status === "complete") {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      ext.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Timed out waiting for the page to finish loading."));
    }, timeoutMs);
    function onUpdated(id: number, info: chrome.tabs.TabChangeInfo): void {
      if (id === tabId && info.status === "complete") {
        clearTimeout(timer);
        ext.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    }
    ext.tabs.onUpdated.addListener(onUpdated);
  });
}

async function sendToContent<T>(tabId: number, message: object): Promise<T> {
  try {
    const first = (await ext.tabs.sendMessage(tabId, message)) as T | undefined;
    const err = lastErrorMessage();
    if (!err && first !== undefined) {
      return first;
    }
    if (err && !isNoReceiver(err)) {
      throw new Error(err);
    }
  } catch (caught) {
    const messageText =
      caught instanceof Error ? caught.message : "Content script message failed.";
    if (!isNoReceiver(messageText)) {
      throw caught instanceof Error ? caught : new Error(messageText);
    }
  }

  await ensureDemoContentScript(tabId);
  await delay(60);
  const retry = (await ext.tabs.sendMessage(tabId, message)) as T | undefined;
  const retryErr = lastErrorMessage();
  if (retryErr) {
    throw new Error(retryErr);
  }
  if (retry === undefined) {
    throw new Error("Content script did not respond after inject.");
  }
  return retry;
}

async function executeOnTab(
  tabId: number,
  action: AgentAction,
): Promise<ExecuteActionResponse> {
  return sendToContent<ExecuteActionResponse>(tabId, {
    type: EXECUTE_ACTION,
    action,
  });
}

async function confirmHighRisk(tabId: number): Promise<HighRiskConfirmResponse> {
  return sendToContent<HighRiskConfirmResponse>(tabId, {
    type: HIGH_RISK_CONFIRM,
  });
}

let loopRunning = false;

export async function runAgentLoop(task: string): Promise<RunAgentLoopResponse> {
  if (loopRunning) {
    return {
      ok: false,
      steps: [],
      error: {
        code: "loop_busy",
        message: "An agent loop is already running.",
      },
    };
  }
  loopRunning = true;
  const steps: AgentLoopStepSummary[] = [];

  try {
    await publishDashboard({
      task,
      loopStatus: "working",
      progress: "Starting agent loop…",
      error: null,
      steps: [],
      lastAction: null,
    });
    for (let stepIndex = 0; stepIndex < MAX_AGENT_STEPS; stepIndex += 1) {
      broadcastProgress(stepIndex, "capture", "Capturing and redacting locally…");
      await publishDashboard({
        loopStatus: "working",
        progress: "Capturing and redacting locally…",
      });
      const sanitized = await captureAndSanitizeDemoTab();
      if (!sanitized.ok) {
        await publishDashboard({
          loopStatus: "error",
          error: sanitized.error.message,
          progress: "",
          steps,
        });
        return { ok: false, error: sanitized.error, steps };
      }
      await publishDashboard({
        detectionCounts: sanitized.detectionCounts,
        lastTimings: sanitized.timings,
        visionBackend: sanitized.visionBackend,
        modelBytes: sanitized.modelBytes,
        lastPayloadBytes: sanitized.payloadBytes,
        lastJpegBytes: sanitized.jpegBytes,
        lastHeapBytes: sanitized.heapBytes ?? null,
        originalPreviewDataUrl: sanitized.originalPreviewDataUrl,
        sanitizedPreviewDataUrl: sanitized.sanitizedPreviewDataUrl,
        faceCount: sanitized.faceCount,
        faceSource: sanitized.faceSource,
      });

      const [tab] = await ext.tabs.query({
        active: true,
        currentWindow: true,
      });
      if (!tab?.id) {
        await publishDashboard({
          loopStatus: "error",
          error: "No active tab for the agent loop.",
          progress: "",
          steps,
        });
        return {
          ok: false,
          steps,
          error: {
            code: "no_active_tab",
            message: "No active tab for the agent loop.",
          },
        };
      }

      broadcastProgress(stepIndex, "vlm", "Sending sanitized context to the VLM…");
      await publishDashboard({
        progress: "Sending sanitized context to the VLM…",
      });
      const ctx = SanitizedContext.fromPayload(sanitized.sanitizedPayload);
      const planned = await sendAgentStep(ctx, { task, stepIndex });
      if (!planned.ok) {
        await publishDashboard({
          loopStatus: "error",
          error: planned.error.message,
          progress: "",
          steps,
        });
        return { ok: false, error: planned.error, steps };
      }

      const { action, confidence, rationale } = planned.data;
      let effectiveAction = action;
      if (
        action.type === "type" &&
        action.target === "portal-password" &&
        steps.some((s) => s.actionType === "type" && s.target === "portal-password")
      ) {
        const submitEl = sanitized.elements.find(
          (el) => el.id === "submit-claim" || /submit/i.test(el.label),
        );
        if (submitEl) {
          effectiveAction = {
            type: "click",
            target: submitEl.id,
            value_source: null,
            value_placeholder: null,
            value: null,
            token_id: null,
          };
        }
      }

      await publishDashboard({
        lastNetworkMs: planned.networkMs,
        lastPayloadBytes: sanitized.payloadBytes,
        lastJpegBytes: sanitized.jpegBytes,
        lastHeapBytes: sanitized.heapBytes ?? null,
        clientRequestSha256: planned.requestSha256,
        lastAction: {
          type: effectiveAction.type,
          target: effectiveAction.target,
          confidence,
          rationale,
        },
      });
      const validated = validateProposedAction(
        effectiveAction,
        confidence,
        sanitized.elements,
      );
      if (!validated.ok) {
        await publishDashboard({
          loopStatus: "error",
          error: validated.message,
          progress: "",
          steps,
        });
        return {
          ok: false,
          steps,
          error: { code: validated.code, message: validated.message },
        };
      }

      if (effectiveAction.type === "done") {
        steps.push({
          stepIndex,
          actionType: effectiveAction.type,
          target: effectiveAction.target,
          confidence,
          rationale,
          outcome: "done",
          captureMs: sanitized.timings.captureMs,
          visionMs: sanitized.timings.visionMs,
          networkMs: planned.networkMs,
          executeMs: 0,
        });
        broadcastProgress(stepIndex, "done", "Agent returned done.");
        logLocalTelemetry({
          timings: {
            ...sanitized.timings,
            networkMs: planned.networkMs,
            executeMs: 0,
          },
          visionBackend: sanitized.visionBackend,
          modelBytes: sanitized.modelBytes,
          detectionCounts: sanitized.detectionCounts,
          redactionCount: sanitized.redactions.length,
          payloadBytes: sanitized.payloadBytes,
          jpegBytes: sanitized.jpegBytes,
          heapBytes: sanitized.heapBytes,
          cacheHit: sanitized.cacheHit,
          faceCount: sanitized.faceCount,
          faceSource: sanitized.faceSource,
          networkMs: planned.networkMs,
          executeMs: 0,
        });
        await publishDashboard({
          loopStatus: "completed",
          progress: "",
          error: null,
          steps,
          lastExecuteMs: 0,
        });
        return { ok: true, steps, doneReason: "done" };
      }

      if (isHighRiskClick(effectiveAction, sanitized.elements)) {
        broadcastProgress(
          stepIndex,
          "confirm",
          "Waiting for Submit confirmation on the page…",
        );
        const confirmation = await confirmHighRisk(tab.id);
        if (!confirmation.ok) {
          await publishDashboard({
            loopStatus: "error",
            error: confirmation.error.message,
            progress: "",
            steps,
          });
          return { ok: false, error: confirmation.error, steps };
        }
        if (!confirmation.confirmed) {
          await publishDashboard({
            loopStatus: "error",
            error: "Submit was not confirmed. Stopping.",
            progress: "",
            steps,
          });
          return {
            ok: false,
            steps,
            error: {
              code: "submit_unconfirmed",
              message: "Submit was not confirmed. Stopping.",
            },
          };
        }
      }

      broadcastProgress(
        stepIndex,
        "execute",
        `Executing ${effectiveAction.type}${effectiveAction.target ? ` → ${effectiveAction.target}` : ""} locally…`,
      );
      await publishDashboard({
        progress: `Executing ${effectiveAction.type}${effectiveAction.target ? ` → ${effectiveAction.target}` : ""} locally…`,
      });
      const executeStarted = performance.now();
      const executed = await executeOnTab(tab.id, effectiveAction);
      const executeMs = Math.round(performance.now() - executeStarted);
      if (!executed.ok) {
        await publishDashboard({
          loopStatus: "error",
          error: executed.error.message,
          progress: "",
          steps,
          lastExecuteMs: executeMs,
        });
        return { ok: false, error: executed.error, steps };
      }

      steps.push({
        stepIndex,
        actionType: effectiveAction.type,
        target: effectiveAction.target,
        confidence,
        rationale,
        outcome: executed.outcome,
        captureMs: sanitized.timings.captureMs,
        visionMs: sanitized.timings.visionMs,
        networkMs: planned.networkMs,
        executeMs,
      });
      logLocalTelemetry({
        timings: {
          ...sanitized.timings,
          networkMs: planned.networkMs,
          executeMs,
        },
        visionBackend: sanitized.visionBackend,
        modelBytes: sanitized.modelBytes,
        detectionCounts: sanitized.detectionCounts,
        redactionCount: sanitized.redactions.length,
        payloadBytes: sanitized.payloadBytes,
        jpegBytes: sanitized.jpegBytes,
        heapBytes: sanitized.heapBytes,
        cacheHit: sanitized.cacheHit,
        faceCount: sanitized.faceCount,
        faceSource: sanitized.faceSource,
        networkMs: planned.networkMs,
        executeMs,
      });
      await publishDashboard({
        steps,
        lastExecuteMs: executeMs,
      });

      if (executed.outcome === "clicked" || executed.outcome === "navigated") {
        await delay(400);
        try {
          await waitTabComplete(tab.id, 8000);
        } catch (caught) {
          const messageText =
            caught instanceof Error
              ? caught.message
              : "Page did not finish loading after the action.";
          await publishDashboard({
            loopStatus: "error",
            error: messageText,
            progress: "",
            steps,
          });
          return {
            ok: false,
            steps,
            error: { code: "page_settle_timeout", message: messageText },
          };
        }
        await delay(250);
      } else {
        await delay(300);
      }
    }

    const maxMessage = `Stopped after ${MAX_AGENT_STEPS} steps without a done action.`;
    await publishDashboard({
      loopStatus: "error",
      error: maxMessage,
      progress: "",
      steps,
    });
    return {
      ok: false,
      steps,
      error: {
        code: "max_steps",
        message: maxMessage,
      },
    };
  } finally {
    loopRunning = false;
  }
}

export function isRunAgentLoopRequest(
  message: unknown,
): message is RunAgentLoopRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === RUN_AGENT_LOOP &&
    "task" in message &&
    typeof (message as RunAgentLoopRequest).task === "string"
  );
}
