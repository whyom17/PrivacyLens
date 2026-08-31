import { useState } from "react";
import {
  CAPTURE_AND_SANITIZE,
  RUN_AGENT_LOOP,
  RUN_AGENT_STEP,
  type CaptureAndSanitizeResponse,
  type RunAgentLoopResponse,
  type RunAgentStepResponse,
} from "../utils/messages";
import { Dashboard } from "../ui/Dashboard";

const DEFAULT_TASK = "Submit reimbursement form";

function send<T>(message: object): Promise<T> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response: T | undefined) => {
      const err = chrome.runtime.lastError?.message;
      if (err) {
        reject(new Error(err));
        return;
      }
      if (response === undefined) {
        reject(new Error("No response. Reload the PrivacyLens extension."));
        return;
      }
      resolve(response);
    });
  });
}

export function Popup() {
  const [task, setTask] = useState(DEFAULT_TASK);
  const [busy, setBusy] = useState(false);
  const [runLabel, setRunLabel] = useState("Run agent");
  const [localError, setLocalError] = useState<string | null>(null);

  async function onSanitize(): Promise<void> {
    setBusy(true);
    setLocalError(null);
    try {
      const result = await send<CaptureAndSanitizeResponse>({
        type: CAPTURE_AND_SANITIZE,
      });
      if (!result.ok) {
        setLocalError(result.error.message);
      }
    } catch (caught) {
      setLocalError(
        caught instanceof Error ? caught.message : "Sanitize pipeline failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onAskVlm(): Promise<void> {
    setBusy(true);
    setLocalError(null);
    try {
      const result = await send<RunAgentStepResponse>({
        type: RUN_AGENT_STEP,
        task: task.trim() || DEFAULT_TASK,
        stepIndex: 0,
      });
      if (!result.ok) {
        setLocalError(result.error.message);
      }
    } catch (caught) {
      setLocalError(
        caught instanceof Error ? caught.message : "Agent step failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function onRunAgent(): Promise<void> {
    setBusy(true);
    setLocalError(null);
    setRunLabel("Starting…");
    try {
      const result = await send<RunAgentLoopResponse>({
        type: RUN_AGENT_LOOP,
        task: task.trim() || DEFAULT_TASK,
      });
      if (!result.ok) {
        setLocalError(result.error.message);
      }
    } catch (caught) {
      setLocalError(
        caught instanceof Error ? caught.message : "Agent loop failed.",
      );
    } finally {
      setBusy(false);
      setRunLabel("Run agent");
    }
  }

  async function onOpenSidePanel(): Promise<void> {
    const win = await chrome.windows.getCurrent();
    if (win.id === undefined) {
      setLocalError("Could not open the side panel (no window id).");
      return;
    }
    await chrome.sidePanel.open({ windowId: win.id });
  }

  return (
    <Dashboard
      compact
      task={task}
      onTaskChange={setTask}
      busy={busy}
      runLabel={busy ? runLabel : "Run agent"}
      onRunAgent={() => void onRunAgent()}
      onSanitize={() => void onSanitize()}
      onAskVlm={() => void onAskVlm()}
      onOpenSidePanel={() => void onOpenSidePanel()}
      localError={localError}
    />
  );
}
