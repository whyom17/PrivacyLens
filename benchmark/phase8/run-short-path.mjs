import { chromium } from "playwright";
import { readFile, writeFile, cp, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import { startMockAgentServer } from "./mockAgentServer.mjs";

// Phase 8 verification (CURSOR_WORKFLOW.md): "Ten consecutive short-path
// runs, >= 8/10 success." Short path = form already open -> redact -> Submit
// (D1 in CURSOR_WORKFLOW.md). This drives the real built extension
// (extension/dist, not a fake) against the real demo portal, but against a
// deterministic mock of `POST /api/agent/step` (see mockAgentServer.mjs) so
// the 10 runs measure the client-side pipeline's own reliability/latency
// rather than a paid VLM's variable response time. Structured the same way
// as benchmark/e2e.mjs (throwaway <all_urls> copy of dist/, same reasoning
// documented there).

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXT_DIST = path.resolve(HERE, "../../extension/dist");
const PORTAL_ROOT = path.resolve(HERE, "../../demo/enterprise-portal");
const TEST_EXT_DIR = path.resolve("/tmp/pw-phase8-extension");
const RUNS = Number(process.argv[2] ?? 10);

/**
 * The confirm dialog (extension/content/pageOverlay.ts) renders inside a
 * *closed* shadow root by design (so an untrusted page script can't reach
 * into it). Confirmed by screenshot during harness development: the dialog
 * really does render on screen with the right text, but Playwright's normal
 * locators (getByRole, page.locator) can't see inside a closed shadow root
 * at all and simply report zero matches forever - a test-harness limitation,
 * not an extension bug. Chrome DevTools Protocol's Accessibility/Input
 * domains operate below that JS-visibility boundary, so they can find the
 * button by its accessible name and click it at its real screen coordinates
 * (a real synthetic mouse click, honoring pointer-events like a real user
 * interaction would).
 */
async function clickByAccessibleName(page, name) {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Accessibility.enable");
    await client.send("DOM.enable");
    const { root } = await client.send("DOM.getDocument", { depth: -1, pierce: true });
    const { nodes } = await client.send("Accessibility.queryAXTree", {
      nodeId: root.nodeId,
      accessibleName: name,
    });
    const node = nodes.find((n) => n.backendDOMNodeId);
    if (process.env.PHASE8_DEBUG) {
      console.log(
        `  [ax query "${name}"] nodes=${nodes.length} found=${Boolean(node)}`,
      );
    }
    if (!node) {
      return false;
    }
    const { model } = await client.send("DOM.getBoxModel", {
      backendNodeId: node.backendDOMNodeId,
    });
    const [x1, y1, , , x3, y3] = model.content;
    const cx = (x1 + x3) / 2;
    const cy = (y1 + y3) / 2;
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: cx,
      y: cy,
    });
    await client.send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: cx,
      y: cy,
      button: "left",
      clickCount: 1,
    });
    await client.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: cx,
      y: cy,
      button: "left",
      clickCount: 1,
    });
    return true;
  } catch (err) {
    if (process.env.PHASE8_DEBUG) {
      console.log(`  [ax click error] ${err instanceof Error ? err.message : err}`);
    }
    return false;
  } finally {
    await client.detach().catch(() => undefined);
  }
}

function servePortal(port = 8080) {
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".svg": "image/svg+xml",
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "");
      const filePath = path.join(PORTAL_ROOT, relative || "index.html");
      if (!filePath.startsWith(PORTAL_ROOT)) {
        res.writeHead(403).end("Forbidden");
        return;
      }
      const body = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(filePath)] ?? "application/octet-stream",
      });
      res.end(body);
    } catch {
      res.writeHead(404).end("Not found");
    }
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve(server);
    });
  });
}

async function main() {
  await rm(TEST_EXT_DIR, { recursive: true, force: true });
  await cp(EXT_DIST, TEST_EXT_DIR, { recursive: true });
  const manifestPath = path.join(TEST_EXT_DIR, "manifest.json");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  manifest.host_permissions = [
    ...new Set([...(manifest.host_permissions ?? []), "<all_urls>"]),
  ];
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const portalServer = await servePortal(8080);
  const mockAgentServer = await startMockAgentServer(8000);
  console.log("portal on :8080, mock agent server on :8000");

  const userDataDir = "/tmp/pw-phase8-profile-" + Date.now();
  // `headless: true` makes Playwright launch the separate chrome-headless-shell
  // binary, which does not support extensions at all (browserContext never
  // gets a serviceworker event — confirmed empirically here). The documented
  // workaround for a display-less box is to launch the *regular* Chromium
  // binary (headless: false picks that binary) but hand it Chrome's own
  // "new" headless mode as a flag, which does support --load-extension.
  const viewportWidth = Number(process.env.PHASE8_VIEWPORT_W ?? 1280);
  const viewportHeight = Number(process.env.PHASE8_VIEWPORT_H ?? 900);
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    viewport: { width: viewportWidth, height: viewportHeight },
    args: [
      "--headless=new",
      `--disable-extensions-except=${TEST_EXT_DIR}`,
      `--load-extension=${TEST_EXT_DIR}`,
    ],
  });

  let sw = context.serviceWorkers()[0];
  if (!sw) sw = await context.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = sw.url().split("/")[2];
  console.log("extension id:", extensionId);

  const results = [];

  for (let run = 1; run <= RUNS; run += 1) {
    const startedAt = Date.now();
    let outcome = "fail";
    let detail = "";
    try {
      const portalPage = await context.newPage();
      if (process.env.PHASE8_DEBUG) {
        portalPage.on("console", (msg) => console.log(`  [portal console] ${msg.text()}`));
        portalPage.on("pageerror", (err) => console.log(`  [portal pageerror] ${err.message}`));
      }
      await portalPage.goto("http://127.0.0.1:8080/reimbursement.html", {
        waitUntil: "networkidle",
      });
      await portalPage.bringToFront();
      // Short path (CURSOR_WORKFLOW.md D1) means "form already open" with
      // Submit already on screen, matching how a person would actually be
      // sitting at this page before invoking the agent. scanDomForPii only
      // reports elements inside the current viewport, so without this the
      // capture wouldn't see submit-claim at all (unrelated to Phase 8 —
      // this is just making the harness match the documented scenario).
      await portalPage
        .locator("#submit-claim")
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);

      const popup = await context.newPage();
      if (process.env.PHASE8_DEBUG) {
        popup.on("console", (msg) => console.log(`  [popup console] ${msg.text()}`));
        popup.on("pageerror", (err) => console.log(`  [popup pageerror] ${err.message}`));
      }
      await popup.goto(`chrome-extension://${extensionId}/popup/index.html`);
      await portalPage.bringToFront();
      await popup.waitForTimeout(100);

      const runBtn = popup.getByRole("button", { name: /Run agent/i });
      await runBtn.click();

      await portalPage.bringToFront();
      let confirmed = false;
      for (let i = 0; i < 40 && !confirmed; i += 1) {
        await portalPage.waitForTimeout(250);
        const overlayCount = await portalPage
          .locator("[data-pl-overlay]")
          .count()
          .catch(() => 0);
        if (process.env.PHASE8_DEBUG) {
          console.log(`  [t+${(i + 1) * 250}ms] overlayCount=${overlayCount}`);
        }
        if (overlayCount > 0) {
          confirmed = await clickByAccessibleName(portalPage, "Confirm Submit");
        }
      }
      if (process.env.PHASE8_DEBUG) {
        const dash = await popup
          .evaluate(async () => {
            const stored = await chrome.storage.session.get("plDashboard");
            return stored?.plDashboard?.lastTimings ?? null;
          })
          .catch((e) => ({ evalError: String(e) }));
        console.log(`  [lastTimings] ${JSON.stringify(dash)}`);
      }
      if (!confirmed && process.env.PHASE8_DEBUG) {
        const errText = await popup
          .locator("text=/error/i")
          .first()
          .textContent()
          .catch(() => null);
        if (errText) console.log(`  [popup error text] ${errText}`);
        const dash = await popup
          .evaluate(async () => {
            const stored = await chrome.storage.session.get("plDashboard");
            return stored;
          })
          .catch((e) => ({ evalError: String(e) }));
        console.log(`  [dashboard state] ${JSON.stringify(dash)}`);
        await portalPage.screenshot({ path: `/tmp/phase8-fail-${run}.png` }).catch(() => undefined);
      }
      if (!confirmed) {
        detail = "confirm dialog never appeared";
      } else {
        await portalPage.waitForURL(/success\.html/, { timeout: 8000 }).catch(() => undefined);
        const url = portalPage.url();
        const bodyText = await portalPage.textContent("body").catch(() => "");
        if (url.includes("success.html") && /CLAIM SUBMITTED/i.test(bodyText ?? "")) {
          outcome = "pass";
        } else {
          detail = `did not reach success page (url=${url})`;
        }
      }

      await popup.close();
      await portalPage.close();
    } catch (caught) {
      detail = caught instanceof Error ? caught.message : String(caught);
    }
    const elapsedMs = Date.now() - startedAt;
    results.push({ run, outcome, elapsedMs, detail });
    console.log(
      `run ${run}/${RUNS}: ${outcome} (${elapsedMs}ms)${detail ? " - " + detail : ""}`,
    );
  }

  await context.close();
  await new Promise((resolve) => portalServer.close(resolve));
  await new Promise((resolve) => mockAgentServer.close(resolve));

  const passCount = results.filter((r) => r.outcome === "pass").length;
  const avgMs =
    results.reduce((sum, r) => sum + r.elapsedMs, 0) / results.length;
  console.log(`\n=== Phase 8 short-path result: ${passCount}/${RUNS} passed, avg ${Math.round(avgMs)}ms/run ===`);
  process.exitCode = passCount >= 8 ? 0 : 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
