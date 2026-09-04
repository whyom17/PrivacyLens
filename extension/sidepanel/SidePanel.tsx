import { useEffect, useState } from "react";
import {
  CAPTURE_AND_SANITIZE,
  OFFSCREEN_WARM_MODELS,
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

export function SidePanel() {
  const [task, setTask] = useState(DEFAULT_TASK);
  const [busy, setBusy] = useState(false);
  const [runLabel, setRunLabel] = useState("Run agent");
  const [localError, setLocalError] = useState<string | null>(null);

  // Phase 8: warm the on-device vision model as soon as the side panel
  // opens (mirrors Popup.tsx) so a run started from here isn't a cold start.
  useEffect(() => {
    chrome.runtime.sendMessage({ type: OFFSCREEN_WARM_MODELS }, () => {
      void chrome.runtime.lastError;
    });
  }, []);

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

  return (
    <Dashboard
      compact={false}
      task={task}
      onTaskChange={setTask}
      busy={busy}
      runLabel={busy ? runLabel : "Run agent"}
      onRunAgent={() => void onRunAgent()}
      onSanitize={() => void onSanitize()}
      onAskVlm={() => void onAskVlm()}
      localError={localError}
    />
  );
}
