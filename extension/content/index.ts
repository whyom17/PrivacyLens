import { isDemoCaptureUrl } from "../utils/origin";
import { ext } from "../utils/browserApi";
import {
  EXECUTE_ACTION,
  HIGH_RISK_CONFIRM,
  SCAN_DOM_PII,
  type ExecuteActionRequest,
  type ExecuteActionResponse,
  type HighRiskConfirmResponse,
  type ScanDomPiiResponse,
} from "../utils/messages";
import { scanDomForPii } from "./scanDom";
import { ensurePlIds, executeAction } from "./execute";
import { promptHighRiskConfirm } from "./pageOverlay";

type ContentWindow = Window & { __securelensContentBound?: boolean };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function registerContentScriptBindings(): void {
  const view = window as ContentWindow;
  if (view.__securelensContentBound) {
    return;
  }
  view.__securelensContentBound = true;

  try {
    document.documentElement.dataset.securelens = "ready";
  } catch {
    // Ignore DOM restriction errors
  }

  if (isDemoCaptureUrl(window.location.href)) {
    ensurePlIds();
  }

  ext.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!isRecord(message) || typeof message.type !== "string") {
      return false;
    }

    if (message.type === SCAN_DOM_PII) {
      try {
        if (!isDemoCaptureUrl(window.location.href)) {
          const response: ScanDomPiiResponse = {
            ok: false,
            error: {
              code: "origin_not_allowed",
              message: "DOM scan is limited to the demo portal origin.",
            },
          };
          sendResponse(response);
          return true;
        }
        ensurePlIds();
        const scan = scanDomForPii();
        sendResponse({ ok: true, scan } satisfies ScanDomPiiResponse);
      } catch (caught) {
        const messageText =
          caught instanceof Error ? caught.message : "DOM PII scan failed.";
        sendResponse({
          ok: false,
          error: { code: "dom_scan_failed", message: messageText },
        } satisfies ScanDomPiiResponse);
      }
      return true;
    }

    if (message.type === EXECUTE_ACTION) {
      const request = message as ExecuteActionRequest;
      void executeAction(request.action)
        .then((result) => {
          sendResponse(result satisfies ExecuteActionResponse);
        })
        .catch((caught: unknown) => {
          const messageText =
            caught instanceof Error ? caught.message : "Action execute failed.";
          sendResponse({
            ok: false,
            error: { code: "execute_unhandled", message: messageText },
          } satisfies ExecuteActionResponse);
        });
      return true;
    }

    if (message.type === HIGH_RISK_CONFIRM) {
      void promptHighRiskConfirm()
        .then((confirmed) => {
          sendResponse({
            ok: true,
            confirmed,
          } satisfies HighRiskConfirmResponse);
        })
        .catch((caught: unknown) => {
          const messageText =
            caught instanceof Error
              ? caught.message
              : "Submit confirmation failed.";
          sendResponse({
            ok: false,
            error: { code: "confirm_failed", message: messageText },
          } satisfies HighRiskConfirmResponse);
        });
      return true;
    }

    return false;
  });
}

registerContentScriptBindings();
