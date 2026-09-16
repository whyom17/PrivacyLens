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
import { openSidebarOrPanel, sendRuntimeMessage } from "../utils/browserApi";

const DEFAULT_TASK = "Submit reimbursement form";

function send<T>(message: object): Promise<T> {
  return sendRuntimeMessage<T>(message);
}

export function Popup() {
  const [task, setTask] = useState(DEFAULT_TASK);
  const [busy, setBusy] = useState(false);
  const [runLabel, setRunLabel] = useState("Run agent");
  const [localError, setLocalError] = useState<string | null>(null);

  // Phase 8: warm the on-device vision model as soon as the popup opens, so
  // by the time the user presses "Run agent" the model is already loaded
  // (or loading) instead of paying that cost on the first real capture.
  // Fire-and-forget: failures here don't block the UI, they just mean the
  // first real capture pays the cold-start cost and fails closed there.
  useEffect(() => {
    void sendRuntimeMessage({ type: OFFSCREEN_WARM_MODELS }).catch(() => undefined);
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

  async function onOpenSidePanel(): Promise<void> {
    try {
      await openSidebarOrPanel();
    } catch (caught) {
      setLocalError(
        caught instanceof Error
          ? caught.message
          : "Could not open the side panel.",
      );
    }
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
