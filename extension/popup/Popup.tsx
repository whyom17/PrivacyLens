import { useState } from "react";
import type { LocalCapture } from "../capture/localCapture";
import {
  CAPTURE_VISIBLE_TAB,
  type CaptureVisibleTabResponse,
} from "../utils/messages";

type PopupView =
  | { status: "idle" }
  | { status: "capturing" }
  | { status: "preview"; capture: LocalCapture }
  | { status: "error"; message: string };

function requestCapture(): Promise<CaptureVisibleTabResponse> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { type: CAPTURE_VISIBLE_TAB },
      (response: CaptureVisibleTabResponse | undefined) => {
        const err = chrome.runtime.lastError?.message;
        if (err) {
          const reloadHint = err.includes("Receiving end")
            ? "Reload the PrivacyLens extension on chrome://extensions, then try again."
            : err;
          reject(new Error(reloadHint));
          return;
        }
        if (!response) {
          reject(new Error("Capture returned no response. Reload the extension."));
          return;
        }
        resolve(response);
      },
    );
  });
}

export function Popup() {
  const [view, setView] = useState<PopupView>({ status: "idle" });

  async function onCapture(): Promise<void> {
    setView({ status: "capturing" });
    try {
      const result = await requestCapture();
      if (!result.ok) {
        setView({ status: "error", message: result.error.message });
        return;
      }
      setView({
        status: "preview",
        capture: {
          kind: "unsanitized_local_capture",
          previewDataUrl: result.previewDataUrl,
          width: result.width,
          height: result.height,
          captureMs: result.captureMs,
        },
      });
    } catch (caught) {
      const message =
        caught instanceof Error ? caught.message : "Capture failed.";
      setView({ status: "error", message });
    }
  }

  return (
    <main className="shell">
      <header>
        <p className="eyebrow">SIH 2026 · PS-26171</p>
        <h1>PrivacyLens</h1>
        <p className="tagline">
          See and operate the screen without sending private information to the
          AI server.
        </p>
      </header>

      <section className="status">
        <p>
          Capture stays on this device. The sanitizer is not wired yet, so
          nothing is sent to the server.
        </p>
        <button
          type="button"
          className="capture"
          onClick={() => void onCapture()}
          disabled={view.status === "capturing"}
        >
          {view.status === "capturing" ? "Capturing…" : "Capture visible tab"}
        </button>
      </section>

      {view.status === "error" ? (
        <p className="error" role="alert">
          {view.message}
        </p>
      ) : null}

      {view.status === "preview" ? (
        <section className="preview">
          <p className="banner" role="status">
            NOT SENT
          </p>
          <img
            src={view.capture.previewDataUrl}
            alt="Local tab capture, not sent to any server"
            width={view.capture.width}
            height={view.capture.height}
          />
          <p className="muted">
            {view.capture.width}×{view.capture.height} · {view.capture.captureMs}{" "}
            ms · canvas copy held in the offscreen document
          </p>
        </section>
      ) : null}
    </main>
  );
}
