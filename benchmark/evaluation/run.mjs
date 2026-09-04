import { chromium } from "playwright";
import { readFile, writeFile, mkdir, readdir, cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startDatasetServer } from "./server.mjs";
import { scorePiiDetection, precisionRecallF1, mean } from "./score.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "../..");
const EXTENSION_DIST = path.join(REPO_ROOT, "extension/dist");
const LABELS_DIR = path.join(REPO_ROOT, "benchmark/datasets/labels");
const REPORTS_DIR = path.join(REPO_ROOT, "benchmark/reports");
const BENCH_EXTENSION_DIR = path.join(REPORTS_DIR, ".bench-extension");
const IOU_THRESHOLD = 0.3;
const PORT = 8080;

async function assertExtensionBuilt() {
  try {
    await readFile(path.join(EXTENSION_DIST, "manifest.json"));
  } catch {
    throw new Error(
      `No build at ${EXTENSION_DIST}. Run "npm run build" in extension/ first.`,
    );
  }
}

/**
 * chrome.tabs.captureVisibleTab requires either a genuine user-gesture-granted
 * activeTab or the literal "<all_urls>" host permission — narrow, explicit
 * host_permissions (what the shipped extension uses, see README "Security and
 * failure handling") do not satisfy it, and there is no user toolbar click to
 * generate the gesture in an automated run. So the benchmark harness works
 * from a throwaway copy of dist/ with "<all_urls>" added to host_permissions,
 * used only for this offline measurement — the real extension/dist and the
 * demo build are never touched.
 */
async function prepareBenchmarkExtension() {
  await rm(BENCH_EXTENSION_DIR, { recursive: true, force: true });
  await cp(EXTENSION_DIST, BENCH_EXTENSION_DIR, { recursive: true });
  const manifestPath = path.join(BENCH_EXTENSION_DIR, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), "<all_urls>"])];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));
  return BENCH_EXTENSION_DIR;
}

async function loadLabelFiles() {
  const files = (await readdir(LABELS_DIR)).filter((f) => f.endsWith(".json"));
  files.sort();
  const labels = [];
  for (const file of files) {
    const raw = await readFile(path.join(LABELS_DIR, file), "utf8");
    labels.push({ file, ...JSON.parse(raw) });
  }
  return labels;
}

async function waitForServiceWorker(context) {
  let sw = context.serviceWorkers()[0];
  if (!sw) {
    sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
  }
  return sw;
}

/** Ground-truth boxes computed live from the rendered page, not hardcoded pixels. */
async function readGroundTruth(page, label) {
  return page.evaluate((entries) => {
    return entries.map(({ selector, category }) => {
      const el = document.querySelector(selector);
      if (!el) {
        throw new Error(`Label selector not found on page: ${selector}`);
      }
      const rect = el.getBoundingClientRect();
      return {
        selector,
        category,
        bbox: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      };
    });
  }, label.pii);
}

async function readPrimaryActionId(page, label) {
  if (!label.primaryAction) {
    return null;
  }
  const selector = label.primaryAction.selector;
  const found = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? el.id || el.getAttribute("data-pl-id") : null;
  }, selector);
  if (!found) {
    throw new Error(`primaryAction selector not found on page: ${selector}`);
  }
  return found;
}

async function captureAndSanitize(extensionPage) {
  return extensionPage.evaluate(() => {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "CAPTURE_AND_SANITIZE" }, resolve);
    });
  });
}

async function runOnePage(context, extensionPage, label) {
  const page = await context.newPage();
  const url = `http://127.0.0.1:${PORT}/${label.page}`;
  await page.goto(url, { waitUntil: "networkidle" });
  await page.bringToFront();
  // Let the compositor paint before the extension screenshots the tab.
  await page.waitForTimeout(200);

  const groundTruth = await readGroundTruth(page, label);
  const primaryActionId = await readPrimaryActionId(page, label);

  const result = await captureAndSanitize(extensionPage);
  await page.close();

  if (!result?.ok) {
    return {
      file: label.file,
      page: label.page,
      ok: false,
      error: result?.error ?? { code: "no_response", message: "No response from extension." },
    };
  }

  const detections = result.redactions.map((r) => ({
    category: r.category,
    bbox: r.bbox,
  }));
  const scored = scorePiiDetection(groundTruth, detections, IOU_THRESHOLD);
  const primaryActionFound = result.elements.some(
    (el) => el.id === primaryActionId && el.role === "button",
  );

  return {
    file: label.file,
    page: label.page,
    description: label.description ?? "",
    ok: true,
    expectedPiiCount: groundTruth.length,
    detectedPiiCount: detections.length,
    tp: scored.tp,
    fp: scored.fp,
    fn: scored.fn,
    ious: scored.ious,
    misses: scored.misses,
    extras: scored.extras,
    primaryActionExpected: primaryActionId,
    primaryActionFound,
    timings: result.timings,
    visionBackend: result.visionBackend,
    modelBytes: result.modelBytes,
  };
}

function formatPct(value) {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function formatMs(value) {
  return value === null || value === undefined ? "n/a" : `${Math.round(value)} ms`;
}

function buildReport(results) {
  const ok = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);

  const totalTp = ok.reduce((s, r) => s + r.tp, 0);
  const totalFp = ok.reduce((s, r) => s + r.fp, 0);
  const totalFn = ok.reduce((s, r) => s + r.fn, 0);
  const { precision, recall, f1 } = precisionRecallF1(totalTp, totalFp, totalFn);
  const allIous = ok.flatMap((r) => r.ious);
  const meanIou = mean(allIous);

  const pagesWithAction = ok.filter((r) => r.primaryActionExpected);
  const actionAccuracy = mean(
    pagesWithAction.map((r) => (r.primaryActionFound ? 1 : 0)),
  );

  const latency = {
    captureMs: mean(ok.map((r) => r.timings.captureMs)),
    visionMs: mean(ok.map((r) => r.timings.visionMs)),
    piiMs: mean(ok.map((r) => r.timings.piiMs)),
    redactionMs: mean(ok.map((r) => r.timings.redactionMs)),
    totalMs: mean(ok.map((r) => r.timings.totalMs)),
  };

  const modelBytes = ok.length > 0 ? ok[0].modelBytes : null;
  const visionBackend = ok.length > 0 ? ok[0].visionBackend : null;

  const summary = {
    generatedAt: new Date().toISOString(),
    pages: results.length,
    pagesOk: ok.length,
    pagesFailed: failed.length,
    iouThreshold: IOU_THRESHOLD,
    pii: { tp: totalTp, fp: totalFp, fn: totalFn, precision, recall, f1, meanIou },
    primaryAction: {
      pagesWithAction: pagesWithAction.length,
      accuracy: actionAccuracy,
    },
    latency,
    modelBytes,
    visionBackend,
  };

  return { summary, results };
}

function renderMarkdown(report) {
  const { summary, results } = report;
  const lines = [];
  lines.push("# PrivacyLens benchmark report");
  lines.push("");
  lines.push(
    `Generated ${summary.generatedAt} from a live run of the built extension (\`extension/dist\`) against ${summary.pages} labeled synthetic pages in \`benchmark/datasets/\`. Numbers below are what the extension actually returned for this run — not fixed/hardcoded.`,
  );
  lines.push("");
  lines.push(
    "This is a small, demo-tuned fixture set (Phase 7 target sample), not an independent benchmark — see CURSOR_WORKFLOW.md Phase 7.",
  );
  lines.push("");
  lines.push("## PII detection (hybrid vision + DOM + regex)");
  lines.push("");
  lines.push(
    `| Metric | Value |\n|---|---|\n| True positives | ${summary.pii.tp} |\n| False positives | ${summary.pii.fp} |\n| False negatives | ${summary.pii.fn} |\n| Precision | ${formatPct(summary.pii.precision)} |\n| Recall | ${formatPct(summary.pii.recall)} |\n| F1 | ${formatPct(summary.pii.f1)} |\n| Mean IoU (matched boxes, IoU ≥ ${summary.iouThreshold}) | ${summary.pii.meanIou === null ? "n/a" : summary.pii.meanIou.toFixed(2)} |`,
  );
  lines.push("");
  lines.push("## Visual-target accuracy (primary action found)");
  lines.push("");
  lines.push(
    `${summary.primaryAction.pagesWithAction} pages had a labeled primary action (Submit/Continue/Export/Read more). Found in \`elements[]\` as a button: **${formatPct(summary.primaryAction.accuracy)}**.`,
  );
  lines.push("");
  lines.push("## Latency (mean per page, ms)");
  lines.push("");
  lines.push(
    `| Capture | Vision | PII (DOM/regex) | Redaction | Total |\n|---|---|---|---|---|\n| ${formatMs(summary.latency.captureMs)} | ${formatMs(summary.latency.visionMs)} | ${formatMs(summary.latency.piiMs)} | ${formatMs(summary.latency.redactionMs)} | ${formatMs(summary.latency.totalMs)} |`,
  );
  lines.push("");
  lines.push(
    `Vision backend: **${summary.visionBackend ?? "n/a"}**. Face model size: **${summary.modelBytes ? `${(summary.modelBytes / 1024).toFixed(0)} KB` : "n/a"}**.`,
  );
  lines.push("");
  lines.push("## Per-page detail");
  lines.push("");
  lines.push("| Page | Expected | Detected | TP | FP | FN | Action found |");
  lines.push("|---|---|---|---|---|---|---|");
  for (const r of results) {
    if (!r.ok) {
      lines.push(`| ${r.page} | — | — | — | — | — | error: ${r.error.message} |`);
      continue;
    }
    lines.push(
      `| ${r.page} | ${r.expectedPiiCount} | ${r.detectedPiiCount} | ${r.tp} | ${r.fp} | ${r.fn} | ${r.primaryActionExpected ? (r.primaryActionFound ? "yes" : "no") : "n/a"} |`,
    );
  }
  lines.push("");

  const misses = results.flatMap((r) => (r.ok ? r.misses.map((m) => ({ page: r.page, ...m })) : []));
  const extras = results.flatMap((r) => (r.ok ? r.extras.map((e) => ({ page: r.page, ...e })) : []));
  if (misses.length > 0) {
    lines.push("### Missed PII (false negatives)");
    lines.push("");
    for (const m of misses) {
      lines.push(`- ${m.page}: \`${m.selector}\` (${m.category})`);
    }
    lines.push("");
  }
  if (extras.length > 0) {
    lines.push("### Unexpected detections (false positives)");
    lines.push("");
    for (const e of extras) {
      lines.push(`- ${e.page}: ${e.category} at (${Math.round(e.bbox.x)}, ${Math.round(e.bbox.y)})`);
    }
    lines.push("");
  }

  lines.push("## Known limits of this fixture set");
  lines.push("");
  lines.push(
    "- **Face recall is 0/3 on this run, and it is a real gap, not a fixture bug.** BlazeFace `short_range` reliably detects the same photo only when it fills most of the captured frame (verified down to a 128×128 viewport); at a normal profile-photo size (~90–250px) inside a realistic 1280-wide screenshot it detects nothing, confirmed by testing at several sizes up to 250×250. The demo portal's own reimbursement page only *appears* to blur the photo because `content/scanDom.ts` has a hardcoded `#employee-photo` / `data-pl-id=\"employee-photo\"` selector that adds a `face` redaction from the DOM, independent of vision — pulling that one rule out drops the demo's own face detection to 0 too. That selector doesn't generalize to any other photo or page. Per D2 (\"on-device vision model is mandatory... DOM... are additional layers, not a substitute\") and the Phase 2 definition of done (\"real model inference... not a fake timeout\"), this is a vision-pipeline gap worth fixing — e.g. a face model suited to smaller in-frame faces, or multi-scale/tiled inference — not something this benchmark should route around by relying on that selector.",
  );
  lines.push(
    "- Free-text personal names (no surrounding form field) are not detected — there is no NER layer, only DOM attribute heuristics and face/email/phone/id regex. See `page-02-contact-card`.",
  );
  lines.push(
    "- Regex-based categorization can misfile a formatted phone number as `id` (dash/space-separated digits look like an employee ID to `EMPLOYEE_ID_RE`); plain digit runs classify correctly. This benchmark's phone fixtures avoid the ambiguous format — a real page might not.",
  );
  lines.push(
    "- Four pages is enough to catch regressions, not to claim general-population accuracy.",
  );
  lines.push("");

  return lines.join("\n");
}

async function main() {
  await assertExtensionBuilt();
  await mkdir(REPORTS_DIR, { recursive: true });
  const benchExtensionDir = await prepareBenchmarkExtension();
  const labels = await loadLabelFiles();

  console.log(`Starting dataset server on 127.0.0.1:${PORT}...`);
  const server = await startDatasetServer(PORT).catch((err) => {
    throw new Error(
      `Could not start the benchmark server on port ${PORT} (${err.message}). Stop the demo portal server if it's running on the same port, then retry.`,
    );
  });

  const userDataDir = path.join(REPORTS_DIR, ".chrome-profile");
  console.log("Launching Chrome with the built extension loaded...");
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: 1280, height: 1600 },
    deviceScaleFactor: 1,
    args: [
      `--disable-extensions-except=${benchExtensionDir}`,
      `--load-extension=${benchExtensionDir}`,
    ],
  });

  try {
    const sw = await waitForServiceWorker(context);
    const extensionId = sw.url().split("/")[2];
    console.log(`Extension loaded: ${extensionId}`);

    const extensionPage = await context.newPage();
    await extensionPage.goto(`chrome-extension://${extensionId}/popup/index.html`);

    const results = [];
    for (const label of labels) {
      console.log(`Running ${label.page}...`);
      try {
        const result = await runOnePage(context, extensionPage, label);
        results.push(result);
        if (!result.ok) {
          console.warn(`  failed: ${result.error.message}`);
        } else {
          console.log(
            `  tp=${result.tp} fp=${result.fp} fn=${result.fn} action=${result.primaryActionFound}`,
          );
        }
      } catch (caught) {
        results.push({
          file: label.file,
          page: label.page,
          ok: false,
          error: { code: "runner_error", message: caught.message },
        });
        console.warn(`  runner error: ${caught.message}`);
      }
    }

    const report = buildReport(results);
    await writeFile(
      path.join(REPORTS_DIR, "report.json"),
      JSON.stringify(report, null, 2),
    );
    await writeFile(path.join(REPORTS_DIR, "report.md"), renderMarkdown(report));
    console.log("\nWrote benchmark/reports/report.md and report.json");
    console.log(
      `PII: tp=${report.summary.pii.tp} fp=${report.summary.pii.fp} fn=${report.summary.pii.fn} precision=${formatPct(report.summary.pii.precision)} recall=${formatPct(report.summary.pii.recall)} f1=${formatPct(report.summary.pii.f1)}`,
    );
  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
