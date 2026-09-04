# Threat model (one-pager)

PrivacyLens's core claim is narrow and structural: **the cloud VLM never receives raw
pixels or secret strings, because the client physically does not have a code path to
send them.** Everything below is either enforced by a TypeScript type boundary, a
server-side schema rejection, or an explicit fail-closed check — not a policy promise.
Maps to the locked invariants in `CURSOR_WORKFLOW.md`.

## What we protect against

| Threat | Mitigation | Where |
|---|---|---|
| Screenshot (with password/face/ID visible) sent to a cloud server | Capture → local vision/PII → redact → network is the only path. `network/sendAgentStep.ts` only accepts the branded `SanitizedContext` type; there is no overload or `any`-typed escape hatch that takes a raw canvas or `ImageData`. Passing raw bytes is a **compile error**, not a runtime check. | `extension/network/`, `extension/privacy/sanitizer.ts` |
| Password / email / ID / name / face leaking into the request body | Hybrid detector (on-device vision for faces + DOM attributes + regex) redacts (blackout/blur/mask) before encode; redaction boxes are burned into pixels at full resolution before any downscale/compression. Server never receives or returns the original string — only `{id, category, bbox, method}`. | `extension/privacy/`, `server/schemas/` |
| Model tries to smuggle a secret back out (e.g. echoing a password in `rationale` or a `value` field) | Action schema forbids a literal `value` carrying a secret; `type` actions carry only `value_source` (`local_vault` \| `user_prompt` \| `existing_value`) resolved **locally**. Server-side and client-side schema validation both reject unexpected fields. | `server/schemas/`, `extension/actions/validate.ts` |
| Prompt injection via page content telling the agent to do something unsafe | Action `type` is allowlisted twice (parse time and execute time) against a fixed enum (`click\|scroll\|type\|select\|navigate\|wait\|done`); target ids are restricted to the sanitized element list and `[a-zA-Z0-9_-]`; `javascript:`/`data:`/`vbscript:`-looking targets/hrefs are rejected. | `extension/network/sendAgentStep.ts`, `extension/actions/validate.ts` |
| A destructive/consequential action fires without the user noticing | High-risk actions (Submit and similar) require an on-page confirm dialog before `content/execute.ts` runs the click. | `extension/content/pageOverlay.ts`, `extension/content/execute.ts` |
| Vision or redaction silently fails and an unredacted frame goes out anyway | Fail-closed: if face detection fails on both WebGPU and WASM, or redaction throws, `buildSanitizedContext` throws and nothing is sent for that step — the loop surfaces an error instead of degrading privacy. | `extension/vision/faceDetector.ts`, `extension/privacy/sanitizer.ts` |
| Server outage / slow response causing a fallback to unsanitized data | Non-2xx, unparsable JSON, and timeouts are terminal for that step. There is no retry path that sends a raw screenshot as a fallback. | `extension/network/sendAgentStep.ts` |
| Extension scripting arbitrary sites | `host_permissions` are scoped to the demo origins only (`127.0.0.1:8080`/`:8000`, `localhost:8080`), not `<all_urls>` — a smaller attack surface for this prototype, not a general browsing tool yet. | `extension/manifest.config.ts` |
| Raw capture persisting on disk | The in-memory offscreen canvas is the only copy of a raw frame; never written to `chrome.storage`/IndexedDB. The sanitized JPEG is a fresh re-encode, which drops source EXIF/metadata by construction. | `extension/offscreen/main.ts` |
| Secrets or API keys committed to the repo | `.env` is gitignored; `.env.example` documents the shape without values; server returns 503 if `VLM_API_KEY` is missing rather than silently downgrading. | `.env.example`, `server/` |

## What is explicitly out of scope for this threat model

- **The cloud VLM provider itself.** We do not control what Gemini/OpenAI-class
  providers do with the sanitized image+metadata they receive over HTTPS. Our claim
  is only that what they receive contains no PII by construction — not that the
  provider is trustworthy in some broader sense.
- **A fully malicious or compromised browser/OS.** If the machine running the
  extension is already compromised (keylogger, malicious extension with broader
  permissions, root access), no browser-extension-level control here helps.
- **Network-layer attacks** (TLS interception with a trusted-but-malicious root CA,
  etc.) beyond standard HTTPS to the FastAPI server.
- **The demo portal's own security** (`demo/enterprise-portal` is a static mock with
  no real auth or backend — it exists to have PII on screen to redact, not to model
  a hardened production portal).

## The one-sentence version

> PrivacyLens is a browser AI agent that can see and operate the screen without
> sending private information to the AI server — enforced by a type boundary and
> fail-closed checks on the client, not by a policy the server promises to follow.
