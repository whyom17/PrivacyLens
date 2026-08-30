import { captureVisibleDemoTab, isCaptureRequest } from "./captureTab";

// Keep the offscreen HTML in the extension package (CRXJS/Vite entry).
void chrome.runtime.getURL("offscreen/index.html");

chrome.runtime.onInstalled.addListener(() => {
  void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
