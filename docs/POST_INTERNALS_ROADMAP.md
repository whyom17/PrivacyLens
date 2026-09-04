# Post-internals roadmap (Phase 10, deferred items)

Phase 10 in `CURSOR_WORKFLOW.md` lists six items, explicitly scoped as "after
internals... not in the 5-day freeze," each a substantial project on its own.
Three were built this pass (local vault encryption, additional Indian-context
PII regex patterns, VLM provider swap-readiness hardening — see the root
README's Phase 10 section and `server/vlm/client.py`). This document covers
the other three, which were deliberately **not** implemented, and why a
half-implementation would have been worse than an honest deferral.

The common reason across all three: each would touch a load-bearing
assumption the working Phase 0–9 demo depends on (a single Chrome MV3
process, a flat single-tab DOM, a fixed action/redaction vocabulary), and a
partial version of any of them is riskier than not having it — a
half-working Firefox build, a half-handled iframe, or a half-built policy
engine is a worse demo story than "not built yet, here is the real plan."

## Firefox extension

**What it would require:**
- A second manifest (Firefox uses MV3 with some API differences — notably
  background pages vs. Chrome's mandatory service worker, and
  `browser.*` vs `chrome.*` namespacing, though `webextension-polyfill`
  covers most of that).
- Re-validating every MV3 API this project actually depends on:
  `chrome.tabs.captureVisibleTab`, `chrome.offscreen` (Firefox has no
  offscreen-document API — the MediaPipe/WASM face-detection inference in
  `extension/offscreen/` would need a different home, likely the background
  script directly, which changes the CSP and lifecycle story), `chrome.storage.session`
  (used by the Phase 10 vault work — availability/behavior needs
  re-verification on Firefox), and `chrome.sidePanel` (Firefox's sidebar API
  is different).
- WebGPU support in Firefox is newer and less consistent than Chrome's — the
  existing WASM fallback path (`extension/vision/faceDetector.ts`) becomes
  the primary path there, not just a fallback, which changes the latency
  numbers in the Phase 8 notes.
- A second build target in `manifest.config.ts` / the Vite config, and a
  second CI/test pass.

**Estimated scope/risk:** Medium-to-large. Not a recompile — the offscreen
document removal alone touches `background/offscreenRpc.ts`,
`offscreen/main.ts`, and every caller of `warmModelsOffscreen()`. High risk
of quietly breaking the invariant that raw frames never leave the in-memory
canvas (Invariant 1) if the offscreen boundary is rebuilt in a hurry.

**Why deferred:** The PS wants Chrome and Firefox, but D5 in
`CURSOR_WORKFLOW.md` already locked Chrome-only for internals. Attempting a
rushed Firefox port risks the offscreen/WASM plumbing that Phase 2 (the
hardest phase, per the workflow doc) already got right on Chrome. Better to
ship one solid platform than two shaky ones.

## Multi-tab / iframe / Shadow DOM

**What it would require:**
- `content/scanDom.ts` and `content/execute.ts` currently assume one flat
  document (`document.querySelectorAll` over the top-level DOM). Iframe
  support means either injecting content scripts into `all_frames` (manifest
  change) and stitching per-frame element lists back into one coordinate
  space (iframe-relative to page-relative bbox math, `scaleCssRectToCapture`
  in `extension/privacy/detectCommon.ts` would need a frame-offset term), or
  reaching into same-origin iframes via `contentDocument` and refusing
  cross-origin ones (which is most real embedded forms).
- Shadow DOM means recursively walking `shadowRoot` on every element in
  `scanDom.ts`'s traversal, including open-only shadow roots (closed shadow
  roots are opaque to content scripts by design — no way around that from an
  extension, which is itself worth documenting as a known ceiling).
- Multi-tab means the background service worker tracking which of possibly
  several tabs the current agent task is running against — the whole
  `background/agentLoop.ts` state machine currently assumes one active tab
  implicitly.
- The action `target` id scheme (`data-pl-id` injected per element) would
  need to be frame/tab-qualified to stay unambiguous, which is a wire-format
  change touching the shared `SanitizedContext`/`UiElement` schema — i.e. it
  is not additive, it is a breaking change to D3's wire format.

**Estimated scope/risk:** Large, and the riskiest of the three deferred
items specifically because it touches the wire format and the redaction
coordinate math that Phase 2/7 spent the most effort getting right
(redaction precision is 20% of the SIH rubric). A bug here silently
mis-redacts (wrong-frame coordinates covering the wrong region), which is
the one failure mode the invariants explicitly forbid being casual about.

**Why deferred:** Real sites need this, but the demo ISRO portal and the
benchmark fixtures are deliberately flat single-tab pages (see README "What
is NOT claimed" — scope is `127.0.0.1:8080`/`:8000`, single tab, no
iframe/Shadow DOM already). Extending coordinate math and the wire schema at
the same time as shipping other Phase 10 work was judged too likely to
introduce a redaction-precision regression without a much larger benchmark
fixture set to catch it (the current 4-page set has zero iframe/shadow-DOM
coverage, so a bug here would go undetected by the existing benchmark).

## Adaptive privacy policies

**What it would require:**
- This is listed against "Future PRD" in `CURSOR_WORKFLOW.md`, i.e. it is
  not yet specified. Before any code: a policy schema (what varies — per-site
  redaction category sets? per-user risk tolerance? per-task sensitivity
  tiers?), a UI for setting/viewing the active policy, and a decision on
  where policy evaluation happens (must stay client-side, per Invariant 1 —
  a policy engine that calls out to the server to decide what to redact
  would itself leak information about what's sensitive on the page).
- The current redaction logic (`extension/privacy/detectCommon.ts`,
  `sanitizer.ts`) is a fixed pipeline: fixed category list
  (`RedactionCategory` in `schemas/contracts.ts`), fixed method-per-category
  mapping (`methodForCategory`), fixed fusion/conservative-merge rules. An
  adaptive policy layer means all of these become configurable, which is a
  meaningful redesign of the privacy filter that Phase 2 built and Phase 6/7
  hardened and benchmarked — not an additive feature on top of it.

**Estimated scope/risk:** Undefined scope (no PRD yet) is itself the risk —
building against an unspecified requirement tends to produce something that
has to be redone once the real PRD lands. This is the clearest case of "do
not half-implement": a fixed, well-tested redaction pipeline the benchmark
can actually measure (Phase 7's whole point) is worth more than a
configurable one whose configurability itself is unverified against any
real requirement.

**Why deferred:** No PRD to build against yet; explicitly listed as future
work in the source-of-truth doc. Building speculative configurability into
the privacy filter — the one component every other invariant depends on
being predictable — before there's a spec to build it against would add risk
with no corresponding, measurable payoff this benchmark can validate.

## Summary

| Item | Scope | Primary risk if rushed | Verdict |
|---|---|---|---|
| Firefox extension | Medium-large | Offscreen/WASM boundary breaks silently | Deferred |
| Multi-tab/iframe/Shadow DOM | Large | Wire-format break + silent mis-redaction | Deferred |
| Adaptive privacy policies | Undefined (no PRD) | Redesigning the one component everything else depends on, against no spec | Deferred |

All three remain accurately reflected in the root `README.md` "What is NOT
claimed" / "Known limits" sections — this document exists to explain *why*,
not to promise a timeline.
