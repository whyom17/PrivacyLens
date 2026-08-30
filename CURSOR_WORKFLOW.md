# PrivacyLens — Cursor Workflow

SIH 2026 · PS-26171 · ISRO · On-device Visual Perception for Light-weight Browser Agents

Use this file as the **operating manual** for Cursor. One phase per focused agent session. Do not start phase N+1 until phase N’s definition of done is green. If a later phase needs a change that violates an invariant, stop and fix the invariant first.

**Sources of truth (in order):** this file’s locked decisions → official PS (`IDEA.md`) → PRD (`PRD_SIH_2026.pdf`). Implementation details in this file win over vague PRD extras when they conflict with the 5-day internals deadline.

---

## How to use this in Cursor

1. Open a **new Agent chat** for each phase. Paste the **Agent prompt** block for that phase.
2. Attach this file + `IDEA.md`. Do not re-litigate architecture unless a locked decision is impossible.
3. After the agent claims done, run the phase **verification** yourself (load unpacked extension, hit the portal, watch the server view).
4. Prefer **small, compiling slices**. Do not rewrite the repo structure mid-phase.
5. Never send a raw screenshot, password, email, ID, or face crop to the network — not in logs, errors, or telemetry.

**Suggested Cursor setup**

- Agent mode for implementation; Ask mode for design questions.
- Keep `extension/`, `server/`, `demo/`, `benchmark/` as separate workstreams only when a phase says they can proceed in parallel.
- After UI changes, verify in the browser (extension popup + portal + server inspector), not by screenshot alone.

---

## Locked product decisions

These are frozen unless the team explicitly overrides them.

| # | Decision |
|---|----------|
| D1 | Full multi-step agent: perceive → redact → plan → navigate / select / type / click until the mock reimbursement is submitted. Pitch also has a **short path**: form already open → redact → Submit. |
| D2 | On-device **vision model is mandatory** (pixels → boxes). DOM + OCR + regex are **additional** layers, not a substitute. |
| D3 | Wire format = **sanitized screenshot + non-secret UI metadata + redaction scheme** (region + category, never original values). |
| D4 | Internals: **cloud VLM** behind FastAPI. Interface must be swappable to open-weights later. |
| D5 | Internals surfaces: **Chrome MV3 + FastAPI + mock ISRO portal + live “what the server received”**. Firefox = after internals. |
| D6 | Server **never** receives or returns secret strings. `type` actions name a **local source** (vault / user prompt / already-filled field). |

**Stack freeze**

| Layer | Choice |
|-------|--------|
| Extension | Chrome Manifest V3, TypeScript |
| Extension UI | React (popup + side panel / overlay) |
| Local ML | ONNX Runtime Web and/or Transformers.js; WebGPU; WASM fallback |
| Face / visual PII | MediaPipe or equivalent in-browser detector |
| Capture | `chrome.tabs.captureVisibleTab` + Canvas; never network until redacted |
| Server | Python FastAPI |
| Reasoning | Cloud VLM (Gemini / GPT-class) via env key |
| Protocol | REST `POST /api/agent/step`; WebSocket only if streaming is needed later |
| Demo | Local static/Next-or-simple HTML **ISRO Employee Services Portal** |
| Deploy | Docker for server; unpacked extension for demo |

---

## Repository layout (create in Phase 0; do not invent a second tree)

```
privacylens/
  extension/
    manifest.json
    background/
    content/
    popup/
    sidepanel/          # or overlay — privacy + task UI
    vision/             # on-device models, inference
    privacy/            # PII fusion, redaction, sanitizer
    actions/            # validate + execute
    network/            # ONLY sanitized payloads
    telemetry/          # local-only timings
    utils/
  models/               # ONNX / wasm weights (git-lfs or download script)
    vision/
    pii/
    face/
  server/
    api/
    agent/
    vlm/
    schemas/
    services/
  demo/
    enterprise-portal/
  benchmark/
    datasets/
    evaluation/
    reports/
  docs/
  README.md
  CURSOR_WORKFLOW.md
  IDEA.md
```

---

## Invariants (every phase)

1. **Capture → local process → redact → network.** Never the reverse.
2. Network module accepts **only** `SanitizedContext` types. Raw `ImageData` / unredacted canvas must not be importable from `network/`.
3. Cloud proposes actions; **extension validates** (target exists, action allowed, confidence, high-risk confirm) then executes.
4. High-risk: `submit`, pay, delete, send → user confirmation (can be one-click in demo, but the gate must exist).
5. If server is down or WebGPU missing: **do not bypass privacy**. WASM or stop + notify.
6. Uncertain PII → **redact conservatively**.
7. Telemetry is local: capture / vision / PII / redaction / network / VLM / execute ms, RAM, CPU, GPU, model size.

---

## Action protocol (implement in Phase 3; schema in Phase 2)

Server may return **one step** per request (loop in the client until `done` or max steps).

```json
{
  "action": {
    "type": "click | scroll | type | select | navigate | wait | done",
    "target": "element_id",
    "value_source": "local_vault | user_prompt | existing_value | null",
    "value_placeholder": null
  },
  "confidence": 0.0,
  "rationale": "non-sensitive"
}
```

Forbidden: `value` containing secrets. Allowed: `value` for non-secret UI (e.g. select `"Conference"`) only when that string is already visible in **sanitized** metadata.

---

## SIH evaluation mapping (optimize in Phase 5–7)

| Metric | Weight | Where it is earned |
|--------|--------|--------------------|
| Visual context accuracy | 25% | Local vision + metadata quality |
| PII detection P/R | 20% | Hybrid detector + benchmark |
| Redaction precision | 20% | Boxes cover PII, not Submit |
| Client resource use | 20% | Model size, inference ms, RAM/CPU/GPU |
| E2E latency | 15% | Per-step telemetry, target &lt; 2–3 s/step |

---

# Phases

## Phase 0 — Repo, contracts, empty shells

**Goal:** A runnable skeleton with shared types and no ML yet.

**Deliverable**

- Monorepo layout above.
- Shared TypeScript (or JSON Schema duplicated in Python) for `SanitizedContext`, `RedactionRegion`, `UiElement`, `AgentStepRequest`, `AgentStepResponse`.
- Extension loads in Chrome (popup says “PrivacyLens”).
- FastAPI `GET /health`.
- Demo portal serves locally (even if ugly).
- `.env.example` for `VLM_API_KEY`; never commit secrets.

**Out of scope:** models, redaction, VLM, actions.

**Verification**

- `chrome://extensions` → Load unpacked → popup opens.
- `uvicorn` health 200.
- Demo URL opens in Chrome.

**Agent prompt**

```
Read CURSOR_WORKFLOW.md (Phase 0 + invariants + repo layout).
Scaffold PrivacyLens exactly as specified. Shared schemas for SanitizedContext.
No ML, no screenshot upload. FastAPI /health. Chrome MV3 popup. Demo portal stub.
```

**Definition of done**

- [ ] Layout matches this file
- [ ] Types exist on client and server
- [ ] Three processes: extension, server, demo

**Calendar (internals):** Day 0 / first half-day.

---

## Phase 1 — Capture + privacy boundary (no cloud image)

**Goal:** Screenshot stays local. A **typed** sanitizer is the only path to “would-be network.”

**Deliverable**

- Capture visible tab in the extension (service worker / offscreen document as required by MV3).
- Canvas copy held in memory.
- `network/` module: function `sendAgentStep(ctx: SanitizedContext)` only.
- Stub sanitizer: pass-through **blocked** — if someone calls send with raw bytes, TypeScript must not compile (branded type / private constructor).
- Local overlay or popup: show captured frame **on device** with a banner “NOT SENT”.

**Verification**

- DevTools Network: capturing does **not** create requests with image payloads.
- Only `/health` or no agent calls yet.

**Agent prompt**

```
Phase 1 of CURSOR_WORKFLOW.md. Implement tab capture + Canvas. Enforce SanitizedContext-only network API.
Show local preview. Do not call the VLM yet.
```

**Definition of done**

- [ ] Capture works on the demo origin
- [ ] No raw screenshot on the wire
- [ ] Types prevent accidental send

**Calendar:** Day 1 morning.

---

## Phase 2 — Local vision + hybrid PII + redaction

**Goal:** The PS-critical client: pixels in, boxes out, redacted image out.

**Deliverable**

- **Vision (required):** in-browser model (ONNX Runtime Web / Transformers.js / MediaPipe) producing bounding boxes for faces and visual sensitive regions. WebGPU preferred; WASM fallback.
- **DOM layer:** `input[type=password]`, `autocomplete`, labels, `type=email|tel`.
- **Text layer:** OCR if feasible in time; else DOM text + regex (email, phone, Indian-ish ID patterns, employee ID).
- Fusion: union of boxes, conservative merge, confidence.
- Privacy filter: black-out passwords, blur faces, mask PII text regions; **do not** cover primary actions (Submit) if they are not PII.
- Output: sanitized PNG/JPEG (quality/size budget) + `elements[]` (non-secret) + `redactions[]` `{id, category, bbox, method}` with **no original strings**.
- Side-by-side or toggle: Original (local) vs Sanitized (what would be sent).

**Models**

- Prefer small quantized weights. Document size (MB) and load time.
- Download script in `models/`; do not dump huge binaries in git if avoidable.

**Verification**

- On the mock portal: password, email, ID, name, face (photo on page) detected.
- Submit button still visible on sanitized image.
- Overlay boxes look tight (redaction precision).

**Agent prompt**

```
Phase 2 of CURSOR_WORKFLOW.md. On-device vision is mandatory (not DOM-only).
Hybrid PII: vision + DOM + regex. Redact locally. Produce SanitizedContext.
WASM fallback if WebGPU missing. Conservative redaction on low confidence.
```

**Definition of done**

- [ ] Real model inference in the browser (not a fake timeout)
- [ ] Faces blurred, passwords blacked, PII masked on demo page
- [ ] SanitizedContext populated
- [ ] Resource numbers logged (inference ms, model size)

**Calendar:** Day 1 afternoon – Day 2. Hardest phase. Do not skip.

---

## Phase 3 — Server VLM + agent loop (still no clicks)

**Goal:** Cloud reasons on **sanitized** context only and returns structured actions.

**Deliverable**

- `POST /api/agent/step`
- Server reconstructs a VLM prompt: user task + redaction legend + metadata + image.
- Prompt states: black boxes / blur = PII; do not ask for hidden values; emit JSON action only.
- Parse/validate JSON against schema; reject extra fields / secret-like `value`.
- Persist last request payload to disk or memory for the **inspector UI** (same bytes received).
- Client loop stub: send one step, display action + confidence in the popup (do not execute yet).

**Verification**

- Inspector shows redacted image — secrets unreadable.
- For task “Submit reimbursement form”, model returns `click` on submit (or equivalent id) with high confidence on the short path.
- Tamper test: if client could send raw image, server still should prefer schema; **client must not** have that path.

**Agent prompt**

```
Phase 3 of CURSOR_WORKFLOW.md. FastAPI agent step + cloud VLM.
Accept only SanitizedContext. Return Action protocol JSON. Inspector of received payload.
No browser execution yet. Never log raw PII.
```

**Definition of done**

- [ ] End-to-end: extension → sanitized POST → JSON action
- [ ] Inspector matches payload
- [ ] Env-based API key

**Calendar:** Day 2–3.

---

## Phase 4 — Local validation and execution

**Goal:** The agent **does the task** on the demo portal.

**Deliverable**

- Map `target` → DOM node (id / data-pl-id injected in content script from metadata).
- Execute: click, scroll, type (from local source), select, navigate, wait.
- Local vault / prompt: e.g. demo user profile in extension storage (name, email, password for **this demo only**).
- Validation: node exists, in viewport or scrolled into view, allowed action list, confidence threshold, confirm on Submit.
- Multi-step loop with max steps and stop on `done` or error.
- Short path + long path on the portal (nav to form, fill non-secrets or secrets from local store, submit).

**Verification (browser, real user flow)**

- Short path: pre-filled page → Confirm → Submit → success state on portal.
- Long path: from portal home, agent reaches submit.
- Secrets: server inspector still has no password/email plaintext.

**Agent prompt**

```
Phase 4 of CURSOR_WORKFLOW.md. Validate and execute actions locally.
type uses value_source only. Confirm high-risk submit. Multi-step loop + short path.
Do not let the server drive the DOM directly.
```

**Definition of done**

- [ ] Click Submit works
- [ ] Type/select/navigate work on the mock portal
- [ ] Secrets stay local
- [ ] Fail closed if target missing

**Calendar:** Day 3.

---

## Phase 5 — Demo portal + judge-facing UX

**Goal:** The internal-round **wow**: original → local privacy view → server view → VLM decision → execution.

**Deliverable**

- Realistic **ISRO Employee Services Portal**: employee name, ID, email, phone, face photo, reimbursement amount + reason, password, Submit, plus at least one nav/select.
- Extension UI:
  - Privacy status (raw transmission blocked, detection counts, connection)
  - Detection counts: face, email, phone, password, ID
  - Current task + status
  - Per-step timings
  - Local vs sanitized vs **server-received** (fetch inspector; must match)
- Success copy: “Task completed. Server never received password, ID, or face.”

**Verification**

- Rehearse the 90-second script twice on a cold Chrome profile.
- Overlay does not hide Submit.
- Portal success page is obvious on a projector.

**Agent prompt**

```
Phase 5 of CURSOR_WORKFLOW.md. Polish demo/enterprise-portal and extension transparency UI.
Judge sequence: original, local redaction, server view, VLM action, local click.
No fake server view — must be the real received payload.
```

**Definition of done**

- [ ] Portal looks like an internal government/enterprise app
- [ ] Five-beat demo works without DevTools
- [ ] Dashboard numbers are real, not hardcoded

**Calendar:** Day 3–4.

---

## Phase 6 — Security, failures, permissions

**Goal:** Story holds if something breaks; threat model from the PRD is visible in behavior.

**Deliverable**

- Confirm dialog for submit.
- WebGPU fail → WASM; if inference fails, **do not send**.
- Server 5xx / timeout → stop, notify, no retry with unsanitized data.
- Host permissions: prefer demo origin + optional “current tab” for demo; document why not `&lt;all_urls&gt;` for the pitch.
- Prompt-injection: ignore action types not in enum; ignore CSS selectors that look like `javascript:`.
- Optional: strip EXIF; disable caching of raw captures on disk.

**Verification**

- Kill the server mid-task → user-visible error, no leak.
- Disable WebGPU (or mock) → still redacts or safe stop.
- Submit confirmation appears.

**Agent prompt**

```
Phase 6 of CURSOR_WORKFLOW.md. Failure handling, action allowlist, high-risk confirm.
Never bypass the privacy filter. WASM fallback path.
```

**Definition of done**

- [ ] Fail closed on vision/server failure
- [ ] Allowlisted actions only
- [ ] Confirmation on submit

**Calendar:** Day 4 morning.

---

## Phase 7 — Benchmarking and resource panel

**Goal:** Numbers for the 100% SIH rubric, even if the set is small.

**Deliverable**

- Synthetic pages in `benchmark/datasets/`: known N PII, 1 face, forms, buttons.
- Labels (JSON): boxes + categories.
- Evaluator: precision/recall/F1 for PII, IoU for redaction, visual-target accuracy (Submit found), latency, RAM, model size.
- Report HTML or Markdown generated locally.
- Extension performance panel reads the same telemetry as the evaluator where possible.

**Targets (prototype, not a lie)**

- Task-relevant UI ≥ 90% on **this** dataset
- PII recall ≥ 95% on **this** dataset (tune portal + detector together; say so)
- Redaction precision ≥ 95% on labeled boxes
- Step latency measured; chase &lt; 2–3 s

**Verification**

- One command: `python -m benchmark.evaluation` (or npm) produces a report.
- Numbers in the popup match an agent step on the portal (order of magnitude).

**Agent prompt**

```
Phase 7 of CURSOR_WORKFLOW.md. Labeled synthetic pages + metrics CLI.
Do not invent scores. Wire telemetry. Conservative claims in README.
```

**Definition of done**

- [ ] Repeatable benchmark
- [ ] Report artifact
- [ ] Dashboard shows real timings

**Calendar:** Day 4 afternoon.

---

## Phase 8 — Latency, model size, reliability pass

**Goal:** Evaluation metrics 4 and 5; demo does not hitch.

**Deliverable**

- Downscale capture before vision if needed; don’t redaction-miss from over-downscale.
- JPEG quality / max dimension for upload of **sanitized** image.
- Parallelize DOM PII vs vision if possible.
- Warm models on extension install / first popup open.
- Idempotent click; wait for portal paint between steps.

**Verification**

- Ten consecutive short-path runs, ≥ 8/10 success.
- Note CPU/GPU/RAM once in README.

**Agent prompt**

```
Phase 8 of CURSOR_WORKFLOW.md. Optimize inference and payload size without weakening redaction.
Keep WASM fallback. Measure before/after.
```

**Definition of done**

- [ ] Documented model size and step latency
- [ ] Stable short-path demo

**Calendar:** Day 5 morning.

---

## Phase 9 — Docs, pitch alignment, freeze

**Goal:** Another engineer (or judge) can run it; PPT matches the product.

**Deliverable**

- `README.md`: install Chrome unpacked, run server, env vars, demo URL, threat model one-pager, what is **not** claimed.
- Script: 5-beat demo + uniqueness (redact-before-send vs Mariner-style).
- Known limits: Firefox later, not all PII types, demo-tuned benchmark.
- License notes for models.

**Verification**

- Cold start from README on a teammate’s machine (Chrome + key).

**Agent prompt**

```
Phase 9 of CURSOR_WORKFLOW.md. README and demo script only. No new features.
Align copy with IDEA.md uniqueness and PRD one-sentence definition.
```

**Definition of done**

- [ ] README cold-start works
- [ ] Feature freeze for internals

**Calendar:** Day 5 afternoon.

---

## Phase 10 — After internals (not in the 5-day freeze)

Do this **after** the college round unless internals is already green.

| Item | Why |
|------|-----|
| Firefox extension | PS says Chrome and Firefox |
| More PII types / better ViT | Finale evaluation set is unknown |
| Open-weights server model | PS preference; swap behind same API |
| Multi-tab / iframe / Shadow DOM | Real sites |
| Stronger local vault | Not demo JSON |
| Adaptive privacy policies | Future PRD |

---

## Parallelism (only if two people / two agents)

Safe in parallel **after Phase 0**:

- **A:** Phase 1–2 (extension vision/privacy)
- **B:** Demo portal visual design (no agent wiring)
- **C:** FastAPI schemas + inspector UI mock with fixture payloads

Do **not** parallelize Phase 2 and a rewrite of capture. Merge on `SanitizedContext`.

---

## Agent session checklist (paste at the end of every prompt)

```
Invariants: redact before network; no secret strings to/from server; validate locally.
Do not expand scope beyond the current phase in CURSOR_WORKFLOW.md.
After code: say how to verify, and which definition-of-done boxes are still open.
```

---

## 5-day internals map

| Day | Phases | Must be true by night |
|-----|--------|------------------------|
| 0–1 | 0, 1, start 2 | Capture local; types; models loading |
| 2 | 2 finish, 3 | Redaction real; VLM returns click JSON |
| 3 | 4, 5 start | Short path executes on portal |
| 4 | 5, 6, 7 | Judge UI + fail-closed + first metrics |
| 5 | 8, 9 | Stable demo + README; freeze |

If time dies, **cut in this order** (never cut 2 or 4’s click path): long-path navigation → OCR → fancy React dashboard → benchmark HTML → Firefox.

Never cut: on-device vision, redaction-before-send, live server inspector, local Submit execution.

---

## One-sentence product (do not dilute in UI copy)

PrivacyLens is a browser AI agent that can see and operate the screen without sending private information to the AI server.
