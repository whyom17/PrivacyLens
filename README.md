# PrivacyLens

**Privacy-preserving on-device vision agent for browser automation**

SIH 2026 · Problem Statement **26171** · Indian Space Research Organisation (ISRO) · Theme: Smart Automation

> PrivacyLens is a browser AI agent that can see and operate the screen without sending private information to the AI server.

[Repository](https://github.com/whyom17/PrivacyLens)

---

## The problem

Browser agents usually screenshot the page and send it to a cloud model. That image can include passwords, faces, IDs, and other PII. Privacy becomes a policy promise, not a guarantee.

PrivacyLens enforces a **privacy boundary on the device**:

```
Capture → local vision + PII detection → redaction → sanitized context → cloud VLM → action proposal → local validation → execute
```

Raw screenshots and secret strings never leave the machine. The server only sees a redacted image plus non-secret UI metadata, and is told the **redaction scheme** (region + category), not the original values.

---

## What we are building

| Surface | Role |
|---------|------|
| Chrome MV3 extension | Capture, on-device vision, hybrid PII, redaction, action execution |
| FastAPI server | Cloud VLM reasoning on sanitized context; structured actions |
| Mock ISRO Employee Services Portal | Demo: reimbursement form with PII, face, password, Submit |
| Inspector | Live view of **exactly** what the server received |

**Demo paths**

- **Short:** form open → redact → cloud → confirm → click Submit  
- **Long:** navigate / select / type (secrets from a **local** store only) until submit

Firefox support is planned after the internal round (PS asks for Chrome and Firefox).

---

## Architecture

```
┌─────────────────────────────────────┐
│ Browser (user device)               │
│  Screen capture (local)             │
│  Vision model (WebGPU / WASM)      │
│  DOM + regex PII                    │
│  Privacy filter                     │
│  Action validator + executor       │
└──────────────┬──────────────────────┘
               │ Sanitized screenshot + metadata
               │ (no secrets)
               ▼
┌─────────────────────────────────────┐
│ Server                              │
│  POST /api/agent/step               │
│  VLM / LLM planner                   │
│  JSON: click | scroll | type | …    │
└──────────────┬──────────────────────┘
               │ Action proposal only
               ▼
         Local execution
```

On-device vision is **required** (pixels → boxes). DOM and regex are extra layers, not a substitute.

---

## SIH evaluation

| Metric | Weight |
|--------|--------|
| Accuracy of visual context | 25% |
| PII detection precision / recall | 20% |
| Precision of redaction | 20% |
| Client-side resource utilization | 20% |
| End-to-end task latency | 15% |

---

## Status

Early scaffolding. Implementation follows `CURSOR_WORKFLOW.md` (phases 0–9 for internals). Agent instructions: `AGENTS.md`.

---

## Stack

- **Extension:** Chrome Manifest V3, TypeScript, React (popup / side panel)
- **Local ML:** ONNX Runtime Web / Transformers.js / MediaPipe; WebGPU with WASM fallback
- **Server:** Python FastAPI, cloud VLM (env key; swappable to open-weights)
- **Demo:** local enterprise portal

---

## Setup

Application code (extension, server, demo) is not in the tree yet. After Phase 0:

1. Clone this repo.
2. Run the FastAPI server (`GET /health`, then `POST /api/agent/step`).
3. Load the unpacked Chrome extension from `extension/`.
4. Open the demo portal.
5. Set `VLM_API_KEY` in `.env` (never commit it).

Exact commands will land with the scaffold.

---

## Privacy rules (non-negotiable)

- Capture → process → redact → network. Never the reverse.
- `type` uses a local value source (`local_vault` / `user_prompt` / `existing_value`). The server must not receive or return secret strings.
- If vision, redaction, or the server fails: **stop**. Do not send unsanitized data.
- High-risk actions (e.g. Submit) require user confirmation.

---

## Docs

| File | Purpose |
|------|---------|
| `IDEA.md` | Official PS + pitch / uniqueness notes |
| `CURSOR_WORKFLOW.md` | Build phases, prompts, definition of done |
| `AGENTS.md` | Invariants and quality bar for contributors |

---

## License

TBD. Third-party model weights keep their original licenses.
