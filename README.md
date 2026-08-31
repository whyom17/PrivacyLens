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

Phase 5: demo portal + judge-facing UX. Popup and side panel show live detection counts, timings, and Original / Sanitized / **Server received** (fetched from the inspector, not a mock). Short path still: form → Run agent → Confirm Submit. Inspector: [http://127.0.0.1:8000/inspector](http://127.0.0.1:8000/inspector). Workflow: `CURSOR_WORKFLOW.md`. Agent rules: `AGENTS.md`.

---

## Stack

- **Extension:** Chrome Manifest V3, TypeScript, React (popup / side panel)
- **Local ML:** MediaPipe Tasks Vision (BlazeFace); WebGPU with WASM fallback
- **Server:** Python FastAPI, cloud VLM (env key; swappable to open-weights)
- **Demo:** local enterprise portal

---

## Setup

Requires Python 3.11+ and Node 20+. Copy `.env.example` to `.env` and set `VLM_API_KEY`. Never commit `.env`.

**Models** (once, needs network):

```bash
./models/download_models.sh
```

**Server** (from repo root):

```bash
python -m venv .venv
source .venv/bin/activate
pip install -r server/requirements.txt pytest
python -m uvicorn server.api.main:app --reload --host 127.0.0.1 --port 8000
```

Health check: `curl http://127.0.0.1:8000/health` → `{"status":"ok","service":"privacylens"}`.

`POST /api/agent/step` accepts only the sanitized schema. Inspector shows the **exact** last request body. If `VLM_API_KEY` is missing, the route returns 503 (fail closed).

**Demo portal:**

```bash
python -m http.server 8080 --directory demo/enterprise-portal
```

Open [http://127.0.0.1:8080/](http://127.0.0.1:8080/) (home) or [reimbursement.html](http://127.0.0.1:8080/reimbursement.html).

**Extension:**

```bash
cd extension && npm install && npm run build
```

Chrome → `chrome://extensions` → Developer mode → Load unpacked → select `extension/dist`. **Reload the extension after each rebuild** (stale service workers are common). Popup title is **PrivacyLens**.

To try Phase 5: start the server with a `VLM_API_KEY`, serve the demo on port 8080, load the unpacked extension. Short path: open [reimbursement.html](http://127.0.0.1:8080/reimbursement.html), popup **Run agent**. Confirm Submit on the **top** overlay (Submit stays visible). Portal success page shows **CLAIM SUBMITTED**. Toggle Original / Sanitized / Server received — the server pane is `GET /api/inspector/last`. Long path: start at [home](http://127.0.0.1:8080/). Detection tiles must change with the page (not a hardcoded “1 face”). DevTools: POST bodies are sanitized JPEG + metadata only.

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
