import { chromium } from "playwright";
import { readFile, writeFile, cp, rm } from "node:fs/promises";
import path from "node:path";

// Real toolbar-icon clicks (which grant activeTab) aren't automatable via
// Playwright/CDP — a click inside a page.goto()-opened copy of popup/index.html
// does NOT count as "invoking the extension" to Chrome, confirmed empirically
// (same as benchmark/evaluation/run.mjs's finding). So this E2E harness, like
// the benchmark one, drives a throwaway copy of dist/ with "<all_urls>" added.
// This is a testing-infra workaround only — extension/dist itself is untouched.
import { fileURLToPath } from 'url';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIST = path.resolve(__dirname, "../extension/dist");
const TEST_EXT_DIR = path.resolve("/tmp/pw-e2e-extension");
await rm(TEST_EXT_DIR, { recursive: true, force: true });
await cp(EXT_DIST, TEST_EXT_DIR, { recursive: true });
const manifestPath = path.join(TEST_EXT_DIR, "manifest.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
manifest.host_permissions = [...new Set([...(manifest.host_permissions ?? []), "<all_urls>"])];
await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

const userDataDir = "/tmp/pw-e2e-profile-" + Date.now();

const context = await chromium.launchPersistentContext(userDataDir, {
  headless: false,
  viewport: { width: 1280, height: 900 },
  args: [
    `--disable-extensions-except=${TEST_EXT_DIR}`,
    `--load-extension=${TEST_EXT_DIR}`,
  ],
});

let sw = context.serviceWorkers()[0];
if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
const extensionId = sw.url().split("/")[2];
console.log("extension id:", extensionId);

const portalPage = await context.newPage();
await portalPage.goto("http://127.0.0.1:8080/reimbursement.html", { waitUntil: "networkidle" });
await portalPage.bringToFront();
console.log("portal loaded");

const popup = await context.newPage();
await popup.goto(`chrome-extension://${extensionId}/popup/index.html`);
console.log("popup loaded");

// Opening the popup page activates its tab; re-activate the portal tab so
// chrome.tabs.query({active:true}) inside the extension resolves to it,
// matching how a real docked popup (which never steals tab focus) behaves.
await portalPage.bringToFront();
await popup.waitForTimeout(100);

await popup.screenshot({ path: "/tmp/e2e-popup-before.png" });

const runBtn = popup.getByRole("button", { name: /Run agent/i });
await runBtn.click();
console.log("clicked Run agent");

// The confirm overlay renders on the PORTAL page inside a closed shadow root.
await portalPage.bringToFront();
const confirmBtn = portalPage.getByRole("button", { name: "Confirm Submit" });
let confirmed = false;
// Real VLM latency varies a lot (a few seconds to well over a minute per step,
// especially on a free-tier key) — this loop is generous on purpose.
for (let i = 0; i < 120 && !confirmed; i += 1) {
  await portalPage.waitForTimeout(1000);
  const count = await confirmBtn.count().catch(() => 0);
  console.log(`  [t+${i + 1}s] confirmBtn count=${count}`);
  if (count > 0) {
    await portalPage.screenshot({ path: "/tmp/e2e-confirm-dialog.png" });
    await confirmBtn.click();
    console.log("clicked Confirm Submit");
    confirmed = true;
  }
}
if (!confirmed) {
  console.log("confirm dialog never appeared");
  await portalPage.screenshot({ path: "/tmp/e2e-confirm-missing.png" });
  await popup.bringToFront();
  await popup.screenshot({ path: "/tmp/e2e-popup-stuck.png" });
}

await portalPage.waitForTimeout(2000);
console.log("portal url after confirm:", portalPage.url());
await portalPage.screenshot({ path: "/tmp/e2e-portal-after.png" });

await popup.bringToFront();
await popup.waitForTimeout(500);
await popup.screenshot({ path: "/tmp/e2e-popup-after.png" });

await context.close();
console.log("done");
