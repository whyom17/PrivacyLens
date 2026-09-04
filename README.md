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

Full threat model (what's protected, how, and what's explicitly out of scope): `docs/THREAT_MODEL.md`. Five-beat demo script with the uniqueness pitch: `docs/DEMO_SCRIPT.md`.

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

Phase 7: benchmarking. `benchmark/` drives the real built extension (Playwright + Chrome, not a mock) against four labeled synthetic pages and reports real PII precision/recall/F1, redaction IoU, visual-target accuracy, and latency — see `benchmark/README.md`. That run surfaced a genuine gap worth knowing about: **on-device face detection currently only works via a hardcoded `#employee-photo` DOM selector, not real vision**, for anything smaller than a near-full-frame face — see `benchmark/reports/report.md` "Known limits" after running it. Phase 6 (security/failures/permissions) is done: fail-closed on vision, redaction, and server errors/timeouts; Submit requires an on-page confirm; the action allowlist and target-id whitelist reject anything not in the sanitized element list. Popup and side panel show live detection counts, timings, and Original / Sanitized / **Server received** (fetched from the inspector, not a mock). Short path still: form → Run agent → Confirm Submit. Inspector: [http://127.0.0.1:8000/inspector](http://127.0.0.1:8000/inspector). Workflow: `CURSOR_WORKFLOW.md`. Agent rules: `AGENTS.md`. Phase 8 (latency/reliability) and Phase 10 (post-internals: encrypted local vault, more PII patterns, VLM provider swap-readiness) are also done — see their sections below and `docs/POST_INTERNALS_ROADMAP.md` for what Phase 10 deliberately left out.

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

## Security and failure handling (Phase 6)

- **Fail closed, everywhere.** If the on-device face detector fails on both WebGPU and WASM, or redaction throws, `buildSanitizedContext` throws and nothing is captured for send — the loop reports an error instead of sending a partially-processed frame.
- **WebGPU → WASM fallback is automatic and silent to the network boundary.** `vision/faceDetector.ts` tries a GPU delegate first and falls back to CPU/WASM on failure; either way inference happens locally before anything is sanitized.
- **Server errors don't retry with weaker data.** `network/sendAgentStep.ts` treats non-2xx responses, unparsable JSON, and a 60s request timeout (kept above the server's own 45s `VLM_TIMEOUT_S`, so a slow-but-successful VLM call isn't aborted client-side first) as terminal for that step — the agent loop stops and surfaces the error. There is no fallback path that sends the raw screenshot.
- **Submit always asks first.** `actions/validate.ts` flags any click on the Submit control as high-risk; `content/pageOverlay.ts` renders an on-page confirm dialog that the content script must resolve before `content/execute.ts` clicks it.
- **Actions are allowlisted twice.** The server's proposed `action.type` is checked against a fixed enum both when parsing the HTTP response (`network/sendAgentStep.ts`) and again before execution (`actions/validate.ts`); unknown types, non-`[a-zA-Z0-9_-]` target ids, and `javascript:`/`data:`/`vbscript:`-looking targets or hrefs are rejected. `type` actions can never carry a literal `value` — only a `value_source` resolved locally.
- **Host permissions are scoped to the demo origins**, not `<all_urls>`: `http://127.0.0.1:8080|localhost:8080` (portal) and `:8000` (agent server). A pitch demo does not need to script arbitrary sites, and a narrower host permission list is a smaller attack surface and an easier Chrome Web Store review story later. Broader/`activeTab`-driven scripting is deferred to Phase 10 (real-site support).
- **No raw capture ever touches disk.** The in-memory canvas in the offscreen document (`offscreen/main.ts`) is the only copy of a raw frame; it is never written to `chrome.storage` or IndexedDB, and the sanitized image is a fresh JPEG re-encode of the canvas, which drops any source EXIF/metadata by construction.

---

## Phase 8 performance notes

Latency/reliability pass per `CURSOR_WORKFLOW.md` Phase 8 ("Evaluation metrics 4 and 5; demo does not hitch"). Changes, all in `extension/`:

- **Vision/DOM parallelization.** `background/captureTab.ts` used to run the content script's DOM/regex PII scan, then the offscreen face-detection inference, strictly one after the other. It now fires both concurrently (`Promise.all`) via a new `OFFSCREEN_DETECT_FACES` RPC (`offscreen/main.ts`, `background/offscreenRpc.ts`) and only fuses + redacts once both land. `privacy/sanitizer.ts`'s `totalMs` now reflects `max(visionMs, piiMs)` instead of their sum, matching the real wall-clock savings.
- **Downscale before vision.** `vision/faceDetector.ts` now caps the image fed to BlazeFace at 1280px on the long edge (`downscaleForVision`), scaling detected boxes back up to full-capture pixels before they're used for redaction — detection runs on a smaller bitmap, but the actual blur/blackout always happens at full resolution, so this cannot cause a redaction miss.
- **Max-dimension + JPEG tuning for the uploaded (sanitized) image only.** `privacy/sanitizer.ts` burns in all redaction boxes at full resolution first, then downsamples the *already-redacted* copy to a 1280px long edge before JPEG-encoding it (quality 0.72) for the network. Boxes are pixels by the time this runs, so shrinking further cannot un-redact anything — it only cuts upload bytes. The raw/original local preview is never touched.
- **Model warm-up.** `background/service-worker.ts` now warms the face detector in the offscreen document on `chrome.runtime.onInstalled`, and `popup/Popup.tsx` / `sidepanel/SidePanel.tsx` send an idempotent `OFFSCREEN_WARM_MODELS` message on mount, so by the time a user presses "Run agent" the model is usually already loaded instead of paying that cost on the first real capture.
- **Idempotent click.** `content/execute.ts` now tracks the last-clicked target and short-circuits an identical click within a 4s window (or one on an already-`disabled`/`aria-disabled` control) into a no-op success, so a retried step or a stale VLM proposal can't double-submit the form.
- **Paint settle between steps.** `content/execute.ts` now waits two animation frames after every click/type/select/navigate before returning, on top of the existing fixed `waitTabComplete` + delay in `background/agentLoop.ts` (already in place from Phase 6), so the next capture isn't racing a not-yet-painted DOM mutation.

**Verification performed**

- `cd extension && npm run build` — `tsc --noEmit` and `vite build` both clean, no TypeScript errors.
- `pytest server/tests` — 11 passed.
- `node benchmark/phase8/run-short-path.mjs 10` — a new harness (`benchmark/phase8/`) that drives the real built extension + real demo portal via Playwright, against a deterministic mock of `POST /api/agent/step` (`benchmark/phase8/mockAgentServer.mjs`) instead of a live paid VLM, so the 10 runs measure the client-side pipeline's own reliability rather than external VLM latency variance (which the existing `benchmark/e2e.mjs` itself notes runs "a few seconds to well over a minute" per step on a free-tier key). Result: **10/10 passed**, avg 1.4s/run wall-clock (this figure includes fixed Playwright/browser overhead — page loads, tab switches — not just the extension's own pipeline; see per-stage numbers below for that).

**Before/after, measured on this machine** (Intel Core i5-13450HX, 16 threads, 16GB RAM, Intel UHD + NVIDIA RTX 3050 laptop GPU; Chromium `--headless=new`, vision backend reported `webgpu`; numbers are `extension/telemetry` output read back from `chrome.storage.session`, not external measurement):

| Viewport | Metric | Before | After |
|---|---|---|---|
| 1280×900 | vision inference (warm) | 42–62 ms | 42–46 ms |
| 1280×900 | sanitized image bytes | ~81 KB | ~81 KB (already ≤ 1280px, no scaling triggered) |
| 1920×1080 | sanitized image bytes | ~106–111 KB | ~55–58 KB (**~48% smaller**) |
| 1920×1080 | vision inference (warm) | 54 ms | 42 ms |
| any | `piiMs` telemetry | always reported `0` (bug: it measured IPC overhead, not the DOM scan) | reports the content script's real scan time (typically 1–2 ms on this portal) |

Honest caveats: this dev box's 1280×900/1920×1080 test viewports are close to the 1280px downscale threshold, so the vision-inference delta is small here — the mechanism is sized for larger/hi-DPI real screenshots (e.g. a 2x-DPR 1920×1080 capture is 3840×2160 raw pixels, well above the cap) where the savings are proportionally larger; that regime wasn't separately reproduced in this pass. No discrete GPU passthrough was verified inside the headless Chromium instance used for benchmarking — `webgpu` backend was reported by the extension's own telemetry, but this was not cross-checked against `chrome://gpu` in that process. The 10/10 short-path result is against a mock server (by design, to isolate client-side reliability); a live-VLM short-path run was not re-executed in this pass beyond what Phase 5–7 already established.

## Phase 10 — after internals (partial, per `CURSOR_WORKFLOW.md`)

Phase 10 lists six items as future work, each substantial on its own. Three
were built this pass; three were deliberately deferred with a written plan
(`docs/POST_INTERNALS_ROADMAP.md`) rather than half-implemented against a
working demo. All three built items keep every existing call site's
signature unchanged.

1. **Stronger local vault** (`extension/actions/vault.ts`). Was plaintext
   `DemoVault` JSON in `chrome.storage.local`. Now AES-256-GCM ciphertext at
   rest, with an opt-in PBKDF2 passphrase mode whose derived key never
   touches disk. See "What is NOT claimed" above for exactly what this does
   and does not protect against. `content/execute.ts` and
   `background/service-worker.ts` — the only call sites — are unchanged.
2. **More PII types** (`extension/privacy/detectCommon.ts`). Added
   format-only Aadhaar-/PAN-/IFSC-**shaped** regex patterns (clearly
   commented as shape-only, not government checksum validation). Deliberately
   did not add a standalone pincode pattern (6 bare digits collides too
   easily with amounts/phone fragments — would cost redaction precision, the
   20%-weighted rubric metric, for little recall gain).
3. **Open-weights server model swap-ability** (`server/vlm/client.py`).
   Confirmed the existing design already met D4: `server/agent/step.py` and
   `server/api/main.py` depend only on the `VlmClient` Protocol and the
   `build_vlm_client()` factory, never a concrete provider class.
   `OpenAICompatVlm` already covers most open-weights serving stacks (vLLM,
   llama.cpp, Ollama) via `VLM_PROVIDER=openai` + `VLM_BASE_URL` — no code
   change needed to swap. Hardened one gap: an unrecognized `VLM_PROVIDER`
   value used to silently fall back to Gemini; it now fails closed with
   `VlmConfigError`. No new model, dependency, or weights were added — this
   is interface readiness only, per the task's explicit "do not actually
   integrate" scope.

**Verification performed (all after the three changes above, on this machine):**

- `cd extension && npm run build` — `tsc --noEmit` + `vite build` clean, no errors.
- `pytest server/tests -q` — **11 passed** (same as pre-Phase-10 baseline;
  the `VlmConfigError` hardening in `client.py` didn't touch any tested path).
- `node benchmark/phase8/run-short-path.mjs 10` — **10/10 passed**, avg
  ~1.9s/run (Playwright + real extension + real demo portal + mocked agent
  server, per the Phase 8 harness) — the short-path demo the judges see
  still completes end to end after the vault/PII changes.
- `cd benchmark && npm run eval` (Phase 7 harness, real built extension +
  Playwright against the 4 labeled fixture pages) — **before and after are
  identical**: `tp=17 fp=0 fn=3, precision=100.0%, recall=85.0%, f1=91.9%`,
  visual-target accuracy 100%. Expected: the fixture pages contain
  Aadhaar-shaped strings (already matched pre-Phase-10) but no PAN/IFSC-shaped
  strings, so the new patterns had nothing new to find on *this* dataset —
  recall did not regress and did not improve here; they extend coverage for
  content this fixture set doesn't happen to contain.
- One process note for anyone re-running the benchmark locally: the
  Playwright harness reuses a persistent Chrome profile at
  `benchmark/reports/.chrome-profile/`. A stale profile from an interrupted
  prior run can cause every page to fail with `Cannot read properties of
  undefined (reading 'inferenceMs')` — this reproduces identically on the
  unmodified pre-Phase-10 code, so it is a pre-existing harness quirk, not a
  Phase 10 regression. Fix: `rm -rf benchmark/reports/.chrome-profile
  benchmark/reports/.bench-extension` and re-run.

## What is NOT claimed

Being honest about this matters more than a clean pitch. PrivacyLens **does not**
claim:

- **General-purpose browsing.** It works against the demo ISRO portal and pages
  shaped like it (`host_permissions` are scoped to `127.0.0.1:8080`/`:8000` and
  `localhost:8080` — not `<all_urls>`). It has not been validated against arbitrary
  real-world sites.
- **Complete PII coverage.** The hybrid detector covers faces (vision), and
  email/phone/employee-ID/password (DOM attributes + regex), plus (Phase 10)
  Aadhaar-/PAN-/IFSC-**shaped** patterns in `extension/privacy/detectCommon.ts`.
  Those three are **format-only pattern matches, not real government ID
  validation** — no checksum/Verhoeff/entity-code verification — clearly
  scoped as synthetic/demo patterns, and they were run back through the Phase 7
  benchmark: no change (still 100%/85.0%/91.9% precision/recall/F1 — the 4
  fixture pages contain no PAN/IFSC-shaped strings, only Aadhaar-shaped ones,
  which the pre-Phase-10 regex already matched). It has **no NER
  layer** — free-text personal names with no surrounding form field are not
  detected (confirmed on the `page-02-contact-card` benchmark fixture). Regex-based
  categorization can also misfile an ambiguous formatted phone number as an
  employee ID. A standalone 6-digit pincode pattern was deliberately **not**
  added — it collides too easily with amounts/phone fragments and would hurt
  redaction precision more than it would help recall.
- **Solved on-device face detection.** The current benchmark run
  (`benchmark/reports/report.md`) measured **0/3 face recall** on labeled pages at
  realistic photo sizes (~90–250px in a 1280px-wide screenshot) — BlazeFace
  `short_range` only reliably fires when the face fills most of the frame. The demo
  portal's own apparent face-blur success comes from a **hardcoded
  `#employee-photo` DOM selector** in `content/scanDom.ts`, not vision, and that
  selector does not generalize to any other photo. This is a known, flagged gap,
  not something papered over — see the benchmark report's "Known limits."
- **Independent-scale benchmark numbers.** `benchmark/datasets/` is 4 small,
  hand-authored synthetic pages tuned alongside the detector (Phase 7's own goal
  statement: "targets, not a lie... say so"). The reported 100% precision / 85%
  recall / 91.9% F1 on PII, and 100% visual-target accuracy, describe this fixture
  set only — they are not a claim about general-population accuracy.
- **Open-weights server model, yet.** The server calls a cloud VLM (Gemini/
  GPT-class) behind an env-configured key. The interface was already, and is
  now more explicitly, swappable (PS preference) — `server/agent/step.py` and
  `server/api/main.py` depend only on the `VlmClient` Protocol and the
  `build_vlm_client()` factory in `server/vlm/client.py`, never on a concrete
  provider class. `OpenAICompatVlm` already talks to any OpenAI-compatible
  `chat/completions` endpoint (`VLM_PROVIDER=openai` + `VLM_BASE_URL`), which
  covers most local open-weights serving stacks (vLLM, llama.cpp `server`,
  Ollama's `/v1` endpoint) with an `.env` change and no code change. **No
  open-weights model is bundled, downloaded, or actually swapped in** — this
  is interface readiness only, confirmed and hardened (unknown
  `VLM_PROVIDER` values now fail closed with `VlmConfigError` instead of
  silently falling back to Gemini) in Phase 10, not a new integration.
- **Multi-tab, iframe, or Shadow DOM support.** The current pipeline assumes a
  single active tab with a flat DOM. Real sites with iframed forms or shadow roots
  are not handled — deliberately deferred; see
  `docs/POST_INTERNALS_ROADMAP.md` for what it would require and why.
- **Firefox support.** The PS asks for Chrome and Firefox; this build is
  Chrome MV3 only. Firefox is explicitly deferred to after the internal round
  (`CURSOR_WORKFLOW.md` D5) — see `docs/POST_INTERNALS_ROADMAP.md`.
- **A hardened, forgotten-passphrase-safe local vault.** (Phase 10 improved this —
  see below — but is still honest about its limits.) The demo `type`-action
  secret source (`extension/actions/vault.ts`) is now AES-256-GCM ciphertext
  at rest in `chrome.storage.local`, not plaintext JSON. In its default
  zero-config mode the AES key is a random per-install value also stored in
  `chrome.storage.local` (mirrored to `chrome.storage.session` for speed) —
  real protection against casual storage inspection / accidental export, but
  **not** against an attacker who can read this extension's own
  `chrome.storage.local` wholesale, since the key sits alongside the
  ciphertext there. An opt-in passphrase mode (`setVaultPassphrase` /
  `unlockVaultWithPassphrase`, implemented but not yet wired to a popup UI
  control) derives the key with PBKDF2-SHA256 and keeps it **only** in
  `chrome.storage.session` (RAM, cleared on browser close) — nothing
  persisted to disk is then sufficient to decrypt the vault. This is not
  claimed as a production-grade credential store (no key rotation, no OS
  keychain integration, no recovery flow).
- **GPU-verified WebGPU in every environment.** The extension reports whichever
  backend (`webgpu` or WASM) it actually initialized via its own telemetry; that
  self-report has not been independently cross-checked against `chrome://gpu` in
  every environment it's been benchmarked in (see Phase 8 notes above).

## Known limits

- **Firefox:** not implemented; Chrome MV3 only for the internal round (see above
  and `docs/POST_INTERNALS_ROADMAP.md`).
- **PII types:** faces + email/phone/employee-ID/password, plus Phase 10's
  format-only Aadhaar-/PAN-/IFSC-shaped patterns; still no free-text name
  (NER) detection, no standalone pincode pattern (too false-positive-prone);
  see "What is NOT claimed."
- **Benchmark:** small (4 pages), demo-tuned fixture set — a regression check, not
  an accuracy claim. Face recall on it is currently 0/3; see
  `benchmark/reports/report.md`. Re-run after the Phase 10 PII patterns: no
  change (fixture set has no PAN/IFSC-shaped strings).
- **Scope:** demo origins only (`127.0.0.1:8080`/`:8000`), single tab, no
  iframe/Shadow DOM — deliberately deferred, see `docs/POST_INTERNALS_ROADMAP.md`.
- **Local vault:** AES-256-GCM at rest as of Phase 10 (see "What is NOT
  claimed"), still not a hardened credential store (no key rotation, no OS
  keychain, default mode's key lives alongside its ciphertext).
- **Reasoning:** cloud VLM only; requires network + a valid `VLM_API_KEY`. The
  server fails closed (503) without one — it does not silently degrade.

---

## Docs

| File | Purpose |
|------|---------|
| `IDEA.md` | Official PS + pitch / uniqueness notes |
| `CURSOR_WORKFLOW.md` | Build phases, prompts, definition of done |
| `AGENTS.md` | Invariants and quality bar for contributors |
| `docs/THREAT_MODEL.md` | What is protected, how, and what's out of scope |
| `docs/DEMO_SCRIPT.md` | 5-beat demo script + uniqueness pitch |
| `docs/POST_INTERNALS_ROADMAP.md` | Phase 10 items deliberately deferred (Firefox, multi-tab/iframe/Shadow DOM, adaptive policies) — scope, risk, why |

---

## License

Project code: TBD (not yet chosen for this repo).

Third-party model weights keep their original upstream licenses — we do not
relicense them:

- **`models/face/blaze_face_short_range.tflite`** — MediaPipe BlazeFace
  (short-range, float16), downloaded from Google's `mediapipe-models` bucket by
  `models/download_models.sh`. MediaPipe's models and code are distributed by
  Google under the **Apache License 2.0**; see the upstream
  [MediaPipe repository](https://github.com/google-ai-edge/mediapipe) for the
  license text and any model-card notes. Not committed to this repo — fetched by
  the download script.
- **`models/face/wasm/`** — MediaPipe Tasks Vision WASM runtime, copied from the
  `@mediapipe/tasks-vision` npm package at build time. Same Apache License 2.0
  terms via that package. Not committed to this repo.
- **`models/vision/`, `models/pii/`** — currently placeholders (no weights
  bundled or downloaded yet); no license obligations beyond this repo's own until
  a real model is added, at which point its license must be recorded here.
- **Demo employee photo** (`demo/enterprise-portal/employee-photo.jpg`) — a
  fictional stock portrait pulled from `randomuser.me` (a public demo-photo API)
  by the download script for the mock portal only; it is not a real employee and
  is not redistributed as this project's own asset.

If a build ships without running `download_models.sh`, no model binaries are
present in git — see `models/README.md`.
