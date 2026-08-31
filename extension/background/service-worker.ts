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

// Keep the offscreen HTML in the extension package (CRXJS/Vite entry).
void chrome.runtime.getURL("offscreen/index.html");

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
  void seedDemoVaultIfMissing();
});

void seedDemoVaultIfMissing();

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
