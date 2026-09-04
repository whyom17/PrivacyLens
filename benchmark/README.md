# Benchmark (Phase 7)

Real numbers from a real run of the built extension against small, labeled synthetic
pages — not fixed/hardcoded metrics. See `CURSOR_WORKFLOW.md` Phase 7 for the goal and targets.

## Run it

```bash
cd extension && npm install && npm run build && cd ..
cd benchmark && npm install && npm run eval
```

A real (headed) Chrome window opens briefly while Playwright drives it — this is
expected, not a hang. Needs port 8080 free (stop the demo portal server first if
it's running) and the face model already downloaded (`./models/download_models.sh`
from the repo root).

Output: `benchmark/reports/report.md` and `report.json`.

## What it measures

For each page in `datasets/pages/` (ground truth in the matching file under
`datasets/labels/`):

- **PII detection precision/recall/F1** — the extension's real `redactions[]`
  (from `CAPTURE_AND_SANITIZE`, the same message the popup's "Capture & redact"
  button sends) matched against hand-labeled elements by category, using IoU ≥ 0.3.
- **Redaction IoU** on matched boxes.
- **Visual-target accuracy** — whether the page's primary action (Submit/Continue/
  Export/etc.) shows up in `elements[]` as a button.
- **Latency** — capture/vision/PII/redaction/total ms, and vision backend + model
  size, all read from the extension's own telemetry, not measured externally.

## How it drives the extension

`evaluation/run.mjs` launches Playwright's Chromium with the built extension loaded
unpacked, serves `datasets/` on `127.0.0.1:8080` (the origin `manifest.config.ts`
already scopes captures to), opens each labeled page, computes ground-truth boxes
live via `getBoundingClientRect()` on the labeled selectors (not hardcoded pixel
coordinates — they track however the page actually renders), and calls
`chrome.runtime.sendMessage({type: "CAPTURE_AND_SANITIZE"})` from an extension-context
page to get the same response the popup UI would.

**One deliberate deviation from the shipped extension:** `chrome.tabs.captureVisibleTab`
requires either a genuine user-gesture-granted `activeTab` or the literal
`"<all_urls>"` host permission — the shipped extension's narrow, explicit
`host_permissions` (see the main README's "Security and failure handling") don't
satisfy it, and there's no toolbar click to generate the gesture in an automated
run. So `run.mjs` copies `extension/dist` to a throwaway
`benchmark/reports/.bench-extension/` and adds `"<all_urls>"` to that copy's
manifest only, for this offline measurement. `extension/dist` and the demo build
are never touched.

## Known gap this benchmark surfaced

Face recall is currently 0/3 on the labeled pages — see "Known limits" in the
generated report for the detail. In short: the on-device face model doesn't
reliably detect a normal profile-photo-sized face in a full page screenshot, and
the demo portal's apparent success comes from a hardcoded `#employee-photo`
DOM selector in `content/scanDom.ts`, not from vision. That selector doesn't
generalize. Flagging here so it isn't missed as "just a report footnote."
