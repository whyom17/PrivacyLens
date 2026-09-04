import {
  isRunAgentStepRequest,
  runRememberedAgentStep,
} from "./agentStep";
import { isRunAgentLoopRequest, runAgentLoop } from "./agentLoop";
import { seedDemoVaultIfMissing } from "../actions/vault";
import {
  captureAndSanitizeDemoTab,
  captureVisibleDemoTab,
  isCaptureAndSanitizeRequest,
  isCaptureRequest,
} from "./captureTab";
import { warmModelsOffscreen } from "./offscreenRpc";
import { OFFSCREEN_WARM_MODELS, type OffscreenWarmModelsRequest } from "../utils/messages";

// Keep the offscreen HTML in the extension package (CRXJS/Vite entry).
void chrome.runtime.getURL("offscreen/index.html");

/**
 * Phase 8: warm the on-device vision model ahead of the first real capture
 * so that step isn't a cold model-load. Safe to call more than once — the
 * detector loader in vision/faceDetector.ts memoizes its in-flight/loaded
 * promise, so a later real capture or a popup-open warm just reuses it.
 * Errors are swallowed here: a failed warm just means the first real capture
 * pays the cold-start cost and fails closed there if the model truly can't
 * load, same as before this phase.
 */
function warmModelsBestEffort(): void {
  void warmModelsOffscreen().catch(() => undefined);
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  if (typeof chrome !== "undefined" && chrome.storage?.session?.setAccessLevel) {
    void chrome.storage.session.setAccessLevel({
      accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS",
    }).catch(() => undefined);
  }
  void seedDemoVaultIfMissing();
  warmModelsBestEffort();
});

if (typeof chrome !== "undefined" && chrome.storage?.session?.setAccessLevel) {
  void chrome.storage.session.setAccessLevel({
    accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS",
  }).catch(() => undefined);
}

void seedDemoVaultIfMissing();

function isWarmModelsRequest(
  message: unknown,
): message is OffscreenWarmModelsRequest {
  return (
    typeof message === "object" &&
    message !== null &&
    "type" in message &&
    message.type === OFFSCREEN_WARM_MODELS
  );
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (isWarmModelsRequest(message)) {
    // Sent by the popup on first open (Popup.tsx) so a fresh service-worker
    // wake-up still gets the model loading before the user hits "Run agent".
    void warmModelsOffscreen()
      .then(sendResponse)
      .catch((caught: unknown) => {
        const messageText =
          caught instanceof Error ? caught.message : "Model warm-up failed.";
        sendResponse({
          ok: false,
          error: { code: "warm_unhandled", message: messageText },
        });
      });
    return true;
  }

  if (isRunAgentLoopRequest(message)) {
    void runAgentLoop(message.task)
      .then(sendResponse)
      .catch((caught: unknown) => {
        const messageText =
          caught instanceof Error
            ? caught.message
            : "Agent loop failed.";
        sendResponse({
          ok: false,
          steps: [],
          error: { code: "agent_loop_unhandled", message: messageText },
        });
      });
    return true;
  }

  if (isRunAgentStepRequest(message)) {
    void runRememberedAgentStep(message.task, message.stepIndex)
      .then(sendResponse)
      .catch((caught: unknown) => {
        const messageText =
          caught instanceof Error
            ? caught.message
            : "Agent step request failed.";
        sendResponse({
          ok: false,
          error: { code: "agent_step_unhandled", message: messageText },
        });
      });
    return true;
  }

  if (isCaptureAndSanitizeRequest(message)) {
    void captureAndSanitizeDemoTab()
      .then(sendResponse)
      .catch((caught: unknown) => {
        const messageText =
          caught instanceof Error
            ? caught.message
            : "Sanitize pipeline failed.";
        sendResponse({
          ok: false,
          error: { code: "sanitize_unhandled", message: messageText },
        });
      });
    return true;
  }

  if (!isCaptureRequest(message)) {
    return;
  }
  void captureVisibleDemoTab()
    .then(sendResponse)
    .catch((caught: unknown) => {
      const messageText =
        caught instanceof Error ? caught.message : "Capture failed.";
      sendResponse({
        ok: false,
        error: { code: "capture_unhandled", message: messageText },
      });
    });
  return true;
});
