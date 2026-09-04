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
const BENCH_EXTENSION_DIR = path.join(REPORTS_DIR, ".bench-resource-extension");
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

async function captureAndSanitize(extensionPage) {
  return extensionPage.evaluate(() => {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: "CAPTURE_AND_SANITIZE" }, resolve);
    });
  });
}

function formatKb(bytes) {
  if (bytes === null || bytes === undefined) return "n/a";
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatMs(ms) {
  if (ms === null || ms === undefined) return "n/a";
  return `${Math.round(ms)} ms`;
}

async function main() {
  await assertExtensionBuilt();
  await mkdir(REPORTS_DIR, { recursive: true });
  const benchExtensionDir = await prepareBenchmarkExtension();
  const labels = await loadLabelFiles();

  console.log(`Starting dataset server on 127.0.0.1:${PORT}...`);
  const server = await startDatasetServer(PORT).catch((err) => {
    throw new Error(
      `Could not start benchmark server on port ${PORT} (${err.message}).`,
    );
  });

  const userDataDir = path.join(REPORTS_DIR, ".chrome-profile-resource");
  console.log("Launching Chrome for Client Resource Benchmark...");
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

    const extensionPage = await context.newPage();
    await extensionPage.goto(`chrome-extension://${extensionId}/popup/index.html`);

    const pageResults = [];
    for (const label of labels) {
      console.log(`Evaluating resource footprint for ${label.page}...`);
      const page = await context.newPage();
      const url = `http://127.0.0.1:${PORT}/${label.page}`;
      await page.goto(url, { waitUntil: "networkidle" });
      await page.bringToFront();
      await page.waitForTimeout(200);

      // Run 1: Cold / Baseline capture
      const res1 = await captureAndSanitize(extensionPage);

      // Run 2: Hot / Cache-Hit test on identical state
      await page.waitForTimeout(100);
      const res2 = await captureAndSanitize(extensionPage);

      await page.close();

      const pb1 = res1.payloadBytes ?? (res1.sanitizedPayload ? JSON.stringify(res1.sanitizedPayload).length : 0);
      const pb2 = res2.payloadBytes ?? (res2.sanitizedPayload ? JSON.stringify(res2.sanitizedPayload).length : 0);

      pageResults.push({
        page: label.page,
        file: label.file,
        baseline: {
          ok: res1.ok,
          timings: res1.timings,
          payloadBytes: pb1,
          heapBytes: res1.heapBytes,
          cacheHit: res1.cacheHit ?? false,
          redactionCount: res1.redactions?.length ?? 0,
        },
        cached: {
          ok: res2.ok,
          timings: res2.timings,
          payloadBytes: pb2,
          heapBytes: res2.heapBytes,
          cacheHit: res2.cacheHit ?? false,
          redactionCount: res2.redactions?.length ?? 0,
        },
      });
    }

    const baselineTotalMs = mean(pageResults.map((r) => r.baseline.timings.totalMs));
    const cachedTotalMs = mean(pageResults.map((r) => r.cached.timings.totalMs));
    const avgPayloadBytes = mean(pageResults.map((r) => r.baseline.payloadBytes ?? 0));

    const summary = {
      generatedAt: new Date().toISOString(),
      totalPagesEvaluated: pageResults.length,
      baselineAvgLatencyMs: baselineTotalMs,
      cachedAvgLatencyMs: cachedTotalMs,
      latencyReductionPct: baselineTotalMs ? ((baselineTotalMs - cachedTotalMs) / baselineTotalMs) * 100 : 0,
      avgPayloadBytes,
      avgPayloadKb: avgPayloadBytes / 1024,
      breakdownMs: {
        captureMs: mean(pageResults.map((r) => r.baseline.timings.captureMs)),
        visionMs: mean(pageResults.map((r) => r.baseline.timings.visionMs)),
        piiMs: mean(pageResults.map((r) => r.baseline.timings.piiMs)),
        redactionMs: mean(pageResults.map((r) => r.baseline.timings.redactionMs)),
        serializationMs: mean(pageResults.map((r) => r.baseline.timings.serializationMs ?? 0)),
      },
    };

    const reportJson = { summary, pageResults };
    await writeFile(
      path.join(REPORTS_DIR, "resource_optimization.json"),
      JSON.stringify(reportJson, null, 2),
    );

    const mdLines = [
      "# Client Resource & Pipeline Performance Benchmark",
      "",
      `Generated ${summary.generatedAt} evaluating SecureLens on-device perception & privacy filtering.`,
      "",
      "## Executive Summary",
      "",
      `| Metric | Baseline | Pipeline Cache-Hit | Optimization Delta |`,
      `|---|---|---|---|`,
      `| Average Step Latency | ${formatMs(summary.baselineAvgLatencyMs)} | ${formatMs(summary.cachedAvgLatencyMs)} | -${summary.latencyReductionPct.toFixed(1)}% latency |`,
      `| Average Payload Size | ${formatKb(summary.avgPayloadBytes)} | ${formatKb(summary.avgPayloadBytes)} | Compressed budget (<250 KB target) |`,
      "",
      "## Local Pipeline Phase Breakdown (Baseline)",
      "",
      `| Pipeline Phase | Mean Latency (ms) |`,
      `|---|---|`,
      `| Capture Frame | ${formatMs(summary.breakdownMs.captureMs)} |`,
      `| Vision Model (WebGPU/WASM) | ${formatMs(summary.breakdownMs.visionMs)} |`,
      `| DOM / Regex PII Scan | ${formatMs(summary.breakdownMs.piiMs)} |`,
      `| Image Redaction Overlays | ${formatMs(summary.breakdownMs.redactionMs)} |`,
      `| Context Serialization | ${formatMs(summary.breakdownMs.serializationMs)} |`,
      "",
      "## Per-Page Detailed Footprint",
      "",
      `| Page | Redactions | Payload Size | Baseline Latency | Cache-Hit Latency | Cache Hit |`,
      `|---|---|---|---|---|---|`,
    ];

    for (const r of pageResults) {
      mdLines.push(
        `| ${r.page} | ${r.baseline.redactionCount} | ${formatKb(r.baseline.payloadBytes)} | ${formatMs(r.baseline.timings.totalMs)} | ${formatMs(r.cached.timings.totalMs)} | ${r.cached.cacheHit ? "Yes" : "No"} |`,
      );
    }

    await writeFile(path.join(REPORTS_DIR, "resource_optimization.md"), mdLines.join("\n"));
    console.log("Wrote benchmark/reports/resource_optimization.json and resource_optimization.md");
    console.log(`Baseline Latency: ${formatMs(summary.baselineAvgLatencyMs)} | Cache-Hit Latency: ${formatMs(summary.cachedAvgLatencyMs)} | Payload: ${formatKb(summary.avgPayloadBytes)}`);

  } finally {
    await context.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
