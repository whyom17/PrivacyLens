# AGENTS.md — PrivacyLens

Instructions for Cursor agents working in this repo. Follow these over generic habits. Product and phase order live in `CURSOR_WORKFLOW.md`. Problem statement: `IDEA.md` (SIH 2026 PS-26171).

## What this is

PrivacyLens is a Chrome MV3 extension + FastAPI server + mock ISRO portal. On-device vision and PII redaction run **before** any network call. A cloud VLM reasons only on **sanitized** context and returns structured actions. The extension **validates and executes** locally. Secrets never go to or from the server.

## Before you write code

1. Read `CURSOR_WORKFLOW.md` for the **current phase**. Do not implement later phases “while you are here.”
2. Respect **locked decisions** (D1–D6) in that file.
3. If a change would send raw pixels or secret strings off-device, **stop**. That is a defect, not a shortcut.

## Non-negotiable invariants

- Capture → local vision/PII → redact → network. Never reverse.
- `network/` may accept only `SanitizedContext` (branded/opaque type). No raw canvas, `data:` URLs of unsanitized frames, or screenshot blobs.
- Server never logs or returns passwords, emails, IDs, names, or face crops.
- `type` actions use `value_source` (`local_vault` | `user_prompt` | `existing_value`). No secret `value` field from the model.
- Cloud proposes; client allowlists `click | scroll | type | select | navigate | wait | done`.
- High-risk (`submit` and similar): user confirmation. Fail **closed** if vision, redaction, or the server fails. Never skip the privacy filter.
- Uncertain PII → redact. Do not cover the primary Submit control unless it is itself PII.
- Telemetry is local-only (timings, RAM, model size). No analytics of page content.

## Definition of “done” (quality bar)

A task is not done if any of these are true:

- A stub, `setTimeout` fake, hardcoded “detected: 1 face”, or placeholder JPEG is presented as a working model or metric.
- Types are `any` to smuggle screenshots onto the wire.
- Server inspector shows different bytes than the client sent.
- Errors are swallowed (`catch {}`) on capture, inference, or execute.
- You did not say **how to verify** (unpacked extension + portal + server).

Prefer real failure (visible error, no send) over a green path that leaks or lies.

## Architecture (do not invent a second tree)

```
extension/   Chrome MV3 TypeScript (popup, content, background, vision, privacy, actions, network)
models/      weights + download script; keep git small
server/      FastAPI: /health, POST /api/agent/step, inspector of last sanitized payload
demo/        enterprise-portal (ISRO employee reimbursement mock)
benchmark/   labeled pages + evaluator CLI
```

Shared contracts (`SanitizedContext`, `UiElement`, `RedactionRegion`, `AgentStepRequest`, `AgentStepResponse`) must stay in sync between TypeScript and Python. Change schema in **both** in the same change.

## Stack

- Extension: TypeScript, React for popup/side panel, Chrome MV3.
- Local ML: ONNX Runtime Web and/or Transformers.js and/or MediaPipe; WebGPU then WASM. A **real** in-browser model is required (PS). DOM + regex are extra layers, not a substitute.
- Server: Python 3.11+, FastAPI, cloud VLM via env (`VLM_API_KEY`). No keys in git.
- Internals: Chrome only. Firefox is post-internals.

## How to implement

- Small, compiling slices. Match existing names and folder roles.
- Parse and validate VLM JSON with a schema. Drop unknown action types.
- Content script owns DOM reads/clicks; service worker owns capture/network as MV3 requires (offscreen document if needed).
- Demo portal: realistic form with name, ID, email, phone, face image, amount, reason, password, Submit, plus navigation/select for the long path.
- Inspector UI must display the **actual** last request body (image + metadata), not a mock.

## Verification (required after behavior changes)

1. Load unpacked extension; hard-reload after changes.
2. Run server; open demo origin.
3. Exercise the path you touched (capture, redact, step, click).
4. Confirm DevTools: no unredacted image payload.
5. Confirm inspector: PII unreadable; Submit still visible on sanitized image for the gold path.

No browser tools: still run the closest check (schema tests, pytest, curl `/health`) and state what you could not click.

## What not to do

- Do not train or download huge models in-session without a documented script.
- Do not add `<all_urls>` unless the current phase requires it; prefer demo origin for the pitch.
- Do not bypass sanitizer “just for debugging” on a branch you will demo.
- Do not commit `.env`, API keys, or raw user captures.
- Do not expand to a general web agent before the mock portal path is stable.

## Phase reminder

If time is cut: never drop on-device vision, redact-before-send, live server inspector, or local Submit. Cut long-path nav, OCR, dashboard chrome, then Firefox.
