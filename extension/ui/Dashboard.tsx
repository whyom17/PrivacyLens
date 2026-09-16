import { useEffect, useState } from "react";
import {
  DASHBOARD_STORAGE_KEY,
  defaultDashboard,
  emptyDetectionCounts,
  type DashboardSnapshot,
} from "./dashboardTypes";
import { formatModelSize } from "../telemetry";
import {
  fetchInspectorLast,
  fetchServerHealth,
  type InspectorLast,
} from "../utils/inspectorClient";
import type { RedactionCategory } from "../schemas/contracts";
import { ext } from "../utils/browserApi";
import { taskCompletedBanner } from "./privacySuccessCopy";

type PreviewMode = "original" | "sanitized" | "server";

const COUNT_TILES: RedactionCategory[] = [
  "face",
  "email",
  "phone",
  "password",
  "id",
];

function dashFromStorage(value: unknown): DashboardSnapshot {
  if (!value || typeof value !== "object") {
    return defaultDashboard();
  }
  return { ...defaultDashboard(), ...(value as DashboardSnapshot) };
}

function countLabel(key: RedactionCategory): string {
  if (key === "id") {
    return "ID";
  }
  return key;
}

export function Dashboard(props: {
  compact: boolean;
  task: string;
  onTaskChange: (value: string) => void;
  busy: boolean;
  runLabel: string;
  onRunAgent: () => void;
  onSanitize: () => void;
  onAskVlm: () => void;
  onOpenSidePanel?: () => void;
  localError: string | null;
}) {
  const [dash, setDash] = useState<DashboardSnapshot>(defaultDashboard);
  const [mode, setMode] = useState<PreviewMode>("sanitized");
  const [serverOk, setServerOk] = useState<boolean | null>(null);
  const [inspector, setInspector] = useState<InspectorLast | null>(null);
  const [inspectorError, setInspectorError] = useState<string | null>(null);

  useEffect(() => {
    void ext.storage.session.get(DASHBOARD_STORAGE_KEY).then((stored) => {
      setDash(dashFromStorage(stored[DASHBOARD_STORAGE_KEY]));
    });
    function onChanged(
      changes: { [key: string]: chrome.storage.StorageChange },
      area: string,
    ): void {
      if (area !== "session" || !changes[DASHBOARD_STORAGE_KEY]) {
        return;
      }
      setDash(dashFromStorage(changes[DASHBOARD_STORAGE_KEY].newValue));
    }
    ext.storage.onChanged.addListener(onChanged);
    return () => ext.storage.onChanged.removeListener(onChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function poll(): Promise<void> {
      const ok = await fetchServerHealth();
      if (!cancelled) {
        setServerOk(ok);
      }
    }
    void poll();
    const id = window.setInterval(() => void poll(), 4000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  useEffect(() => {
    if (mode !== "server" && !dash.clientRequestSha256 && dash.loopStatus !== "completed") {
      return;
    }
    let cancelled = false;
    async function loadInspector(): Promise<void> {
      try {
        const last = await fetchInspectorLast();
        if (!cancelled) {
          setInspector(last);
          setInspectorError(null);
        }
      } catch (caught) {
        const message =
          caught instanceof Error
            ? caught.message
            : "Could not fetch the server inspector.";
        if (!cancelled) {
          setInspectorError(message);
        }
      }
    }
    void loadInspector();
    return () => {
      cancelled = true;
    };
  }, [mode, dash.clientRequestSha256, dash.updatedAt, dash.loopStatus]);

  const counts = dash.detectionCounts ?? emptyDetectionCounts();
  const countsReady = dash.detectionCounts !== null;
  const shaMatch =
    inspector?.sha256 && dash.clientRequestSha256
      ? inspector.sha256 === dash.clientRequestSha256
      : null;

  const previewSrc =
    mode === "original"
      ? dash.originalPreviewDataUrl
      : mode === "sanitized"
        ? dash.sanitizedPreviewDataUrl
        : inspector?.imageDataUrl ?? null;

  const completedBanner = taskCompletedBanner({
    loopCompleted: dash.loopStatus === "completed",
    inspectorReceived: Boolean(inspector?.received),
    shaMatch,
    categories: inspector?.redactionCategories ?? [],
  });

  const banner =
    mode === "original"
      ? "NOT SENT · local only"
      : mode === "sanitized"
        ? dash.clientRequestSha256
          ? "Sanitized frame (what we POST)"
          : "NOT SENT · local sanitized preview"
        : inspector?.received
          ? "LIVE inspector · exact last POST"
          : "Server has not received a step yet";

  return (
    <main className={props.compact ? "shell" : "shell shell-wide"}>
      <header>
        <p className="eyebrow">SIH 2026 · PS-26171</p>
        <h1>SecureLens</h1>
        <p className="tagline">
          On-device vision redacts PII before anything can leave this browser.
        </p>
      </header>

      <section className="status-row" aria-label="Privacy status">
        <p className="pill ok">Raw transmission blocked</p>
        <p className={serverOk ? "pill ok" : "pill warn"}>
          {serverOk === null
            ? "Server…"
            : serverOk
              ? "Server connected"
              : "Server unreachable"}
        </p>
      </section>

      <section className="counts" aria-label="Detection counts">
        {COUNT_TILES.map((key) => (
          <div className="count-tile" key={key}>
            <span className="count-num">
              {countsReady ? counts[key] : "—"}
            </span>
            <span className="count-label">{countLabel(key)}</span>
          </div>
        ))}
      </section>
      <p className="muted hint">
        Counts come from the last local redaction (vision + DOM + regex). They
        are not hardcoded.
        {countsReady
          ? ` Faces: ${dash.faceCount ?? counts.face} · source ${dash.faceSource ?? "none"}.`
          : ""}
      </p>

      <section className="status">
        <label className="task-label" htmlFor="agent-task">
          Current task
        </label>
        <input
          id="agent-task"
          className="task-input"
          value={props.task}
          onChange={(event) => props.onTaskChange(event.target.value)}
          disabled={props.busy}
        />
        <p className="muted">
          Status:{" "}
          {dash.loopStatus === "working"
            ? dash.progress || "Working…"
            : dash.loopStatus === "completed"
              ? "Completed"
              : dash.loopStatus === "error"
                ? "Stopped"
                : "Idle"}
        </p>
        <button
          type="button"
          className="capture"
          onClick={props.onRunAgent}
          disabled={props.busy}
        >
          {props.runLabel}
        </button>
        <button
          type="button"
          className="capture secondary"
          onClick={props.onSanitize}
          disabled={props.busy}
        >
          Capture & redact
        </button>
        <button
          type="button"
          className="capture secondary"
          onClick={props.onAskVlm}
          disabled={props.busy}
        >
          Plan one step (no execute)
        </button>
        {props.onOpenSidePanel ? (
          <button
            type="button"
            className="capture secondary"
            onClick={props.onOpenSidePanel}
            disabled={props.busy}
          >
            Open side panel
          </button>
        ) : null}
      </section>

      {completedBanner.text ? (
        <p
          className={completedBanner.kind === "privacy_ok" ? "banner ok" : "banner"}
          role="status"
        >
          {completedBanner.text}
        </p>
      ) : null}

      {props.localError || dash.error ? (
        <p className="error" role="alert">
          {props.localError || dash.error}
        </p>
      ) : null}

      {dash.lastTimings ? (
        <section className="timings" aria-label="Local vs cloud timings">
          <h2>Client resources (this capture)</h2>
          <p className="timing-group-label">Local preprocess</p>
          <ul>
            <li>capture {dash.lastTimings.captureMs} ms</li>
            <li>vision {dash.lastTimings.visionMs} ms</li>
            <li>PII {dash.lastTimings.piiMs} ms</li>
            <li>redact {dash.lastTimings.redactionMs} ms</li>
            {dash.lastTimings.serializationMs !== undefined ? (
              <li>encode {dash.lastTimings.serializationMs} ms</li>
            ) : null}
            <li>local total {dash.lastTimings.totalMs} ms</li>
          </ul>
          <p className="timing-group-label">Cloud / execute</p>
          <ul>
            <li>
              network/VLM{" "}
              {dash.lastNetworkMs !== null ? `${dash.lastNetworkMs} ms` : "—"}
            </li>
            <li>
              execute{" "}
              {dash.lastExecuteMs !== null ? `${dash.lastExecuteMs} ms` : "—"}
            </li>
          </ul>
          <p className="muted">
            {dash.visionBackend ?? "—"} · model{" "}
            {dash.modelBytes !== null ? formatModelSize(dash.modelBytes) : "—"}
            {dash.lastJpegBytes !== null
              ? ` · JPEG ${formatModelSize(dash.lastJpegBytes)}`
              : ""}
            {dash.lastPayloadBytes !== null
              ? ` · payload ${formatModelSize(dash.lastPayloadBytes)}`
              : ""}
            {dash.lastHeapBytes !== null
              ? ` · JS heap ${formatModelSize(dash.lastHeapBytes)}`
              : ""}
          </p>
          <p className="muted hint">
            Live telemetry. JS heap is omitted when Chrome does not expose it
            — not process RAM.
          </p>
        </section>
      ) : null}

      {dash.lastAction ? (
        <div className="action-card">
          <p className="action-type">
            VLM {dash.lastAction.type}
            {dash.lastAction.target ? ` → ${dash.lastAction.target}` : ""}
          </p>
          <p className="muted">
            confidence {dash.lastAction.confidence.toFixed(2)}
          </p>
          <p className="muted">{dash.lastAction.rationale}</p>
        </div>
      ) : null}

      {dash.steps.length > 0 ? (
        <ol className="step-log">
          {dash.steps.map((step) => (
            <li key={step.stepIndex}>
              <strong>
                {step.actionType}
                {step.target ? ` → ${step.target}` : ""}
              </strong>
              <span className="muted">
                {" "}
                · {step.outcome} · vis {step.visionMs} ms · net {step.networkMs}{" "}
                ms · exec {step.executeMs} ms
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      {dash.originalPreviewDataUrl || dash.sanitizedPreviewDataUrl ? (
        <section className="preview">
          <p className="banner" role="status">
            {banner}
          </p>
          <p className="muted hint">Five-beat proof (no DevTools)</p>
          <div className="toggle three" role="group" aria-label="Preview mode">
            <button
              type="button"
              className={mode === "original" ? "active" : ""}
              onClick={() => setMode("original")}
            >
              Original
              <span className="toggle-sub">NOT SENT</span>
            </button>
            <button
              type="button"
              className={mode === "sanitized" ? "active" : ""}
              onClick={() => setMode("sanitized")}
            >
              Sanitized
              <span className="toggle-sub">local redact</span>
            </button>
            <button
              type="button"
              className={mode === "server" ? "active" : ""}
              onClick={() => setMode("server")}
            >
              Server received
              <span className="toggle-sub">live inspector</span>
            </button>
          </div>
          {mode === "server" && inspectorError ? (
            <p className="error" role="alert">
              {inspectorError}
            </p>
          ) : previewSrc ? (
            <img
              src={previewSrc}
              alt={
                mode === "original"
                  ? "Original local capture, not sent"
                  : mode === "sanitized"
                    ? "Sanitized preview"
                    : "Last payload the inspector stored"
              }
            />
          ) : (
            <p className="muted">No image for this pane yet.</p>
          )}
          {mode === "server" ? (
            <p className={shaMatch === false ? "error" : "muted"}>
              Inspector SHA{" "}
              {inspector?.sha256 ? inspector.sha256.slice(0, 12) : "—"}
              {dash.clientRequestSha256
                ? ` · client ${dash.clientRequestSha256.slice(0, 12)}`
                : ""}
              {shaMatch === true
                ? " · match (same bytes the client sent)"
                : shaMatch === false
                  ? " · mismatch — not this POST"
                  : " · waiting for client SHA"}
              {" · "}
              <a
                href="http://127.0.0.1:8000/inspector"
                target="_blank"
                rel="noreferrer"
              >
                Open inspector
              </a>
            </p>
          ) : null}
        </section>
      ) : null}
    </main>
  );
}
