import test from "node:test";
import assert from "node:assert/strict";

// Mock DomScanResult for cache unit testing
function createMockDom(pageUrl, width = 1280, height = 720, elCount = 3) {
  return {
    pageUrl,
    viewportCss: { width, height },
    devicePixelRatio: 1,
    detections: [
      { category: "email", bbox: { x: 100, y: 100, width: 200, height: 30 }, method: "blackout", confidence: 0.9, source: "dom" },
    ],
    elements: Array.from({ length: elCount }, (_, i) => ({
      id: `el-${i}`,
      role: "input",
      label: `Field ${i}`,
      bbox: { x: 10, y: 10 * i, width: 100, height: 20 },
    })),
    submitBBox: { x: 500, y: 500, width: 100, height: 40 },
    scanMs: 5,
  };
}

class PipelineCache {
  constructor() {
    this.cache = null;
    this.maxTtlMs = 15000;
  }

  computeFingerprint(dom) {
    const elIds = dom.elements.map((el) => `${el.id}:${el.role}`).join("|");
    const detSummary = dom.detections
      .map((d) => `${d.category}:${d.bbox.x},${d.bbox.y}`)
      .join(";");
    return `${dom.pageUrl}#${dom.viewportCss.width}x${dom.viewportCss.height}#${elIds}#${detSummary}`;
  }

  get(dom) {
    if (!this.cache) return null;
    const now = Date.now();
    if (now - this.cache.timestamp > this.maxTtlMs) {
      this.cache = null;
      return null;
    }
    const currentFingerprint = this.computeFingerprint(dom);
    if (this.cache.fingerprint === currentFingerprint) {
      return this.cache;
    }
    return null;
  }

  set(dom, fusedDetections) {
    const fingerprint = this.computeFingerprint(dom);
    this.cache = {
      fingerprint,
      fusedDetections: [...fusedDetections],
      pageUrl: dom.pageUrl,
      timestamp: Date.now(),
    };
  }

  clear() {
    this.cache = null;
  }
}

test("PipelineCache returns hit on identical DOM state", () => {
  const cache = new PipelineCache();
  const dom1 = createMockDom("http://127.0.0.1:8080/reimbursement");
  const detections = [{ category: "email", bbox: { x: 100, y: 100, width: 200, height: 30 } }];

  assert.equal(cache.get(dom1), null);
  cache.set(dom1, detections);

  const cached = cache.get(dom1);
  assert.notEqual(cached, null);
  assert.equal(cached.fusedDetections.length, 1);
});

test("PipelineCache invalidates on page URL or element mutation", () => {
  const cache = new PipelineCache();
  const dom1 = createMockDom("http://127.0.0.1:8080/reimbursement", 1280, 720, 3);
  cache.set(dom1, []);

  // Different page
  const dom2 = createMockDom("http://127.0.0.1:8080/other", 1280, 720, 3);
  assert.equal(cache.get(dom2), null);

  // Different elements
  const dom3 = createMockDom("http://127.0.0.1:8080/reimbursement", 1280, 720, 5);
  assert.equal(cache.get(dom3), null);
});
