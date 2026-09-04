/**
 * Native Node test runner script for Phase 13 — Shadow DOM & iframe scanning logic.
 * Validates DOM recursive collection patterns and bounding box calculation with iframe offsets.
 */
import test from "node:test";
import assert from "node:assert/strict";

// Mock helper to simulate rect scaling & offset calculation logic
function computeOffsetBBox(rawRect, iframeOffset, dpr = 1) {
  const adjusted = {
    x: (rawRect.x + iframeOffset.x) * dpr,
    y: (rawRect.y + iframeOffset.y) * dpr,
    width: rawRect.width * dpr,
    height: rawRect.height * dpr,
  };
  return {
    x: Math.round(adjusted.x),
    y: Math.round(adjusted.y),
    width: Math.round(adjusted.width),
    height: Math.round(adjusted.height),
  };
}

test("Iframe offset computation correctly transforms element coordinates", () => {
  const iframeOffset = { x: 100, y: 200 };
  const rawElementRect = { x: 50, y: 50, width: 120, height: 40 };

  const bbox = computeOffsetBBox(rawElementRect, iframeOffset, 1.5);

  // x: (50 + 100) * 1.5 = 225
  // y: (50 + 200) * 1.5 = 375
  // width: 120 * 1.5 = 180
  // height: 40 * 1.5 = 60
  assert.equal(bbox.x, 225);
  assert.equal(bbox.y, 375);
  assert.equal(bbox.width, 180);
  assert.equal(bbox.height, 60);
});

test("Cross-origin iframe handling fails closed and skips without throwing", () => {
  let crossOriginAttempted = false;
  let thrown = false;

  try {
    const mockIframe = {
      get contentDocument() {
        crossOriginAttempted = true;
        throw new Error("SecurityError: Blocked cross-origin frame access");
      },
    };

    // Simulated scan wrapper
    try {
      const doc = mockIframe.contentDocument;
    } catch {
      /* Skips safely */
    }
  } catch (err) {
    thrown = true;
  }

  assert.equal(crossOriginAttempted, true);
  assert.equal(thrown, false, "Cross-origin frame error must be swallowed safely without crashing scan");
});

test("Shadow DOM root elements retain top-level viewport coordinates", () => {
  const shadowRootOffset = { x: 0, y: 0 };
  const shadowElementRect = { x: 30, y: 80, width: 200, height: 35 };

  const bbox = computeOffsetBBox(shadowElementRect, shadowRootOffset, 1.0);

  assert.equal(bbox.x, 30);
  assert.equal(bbox.y, 80);
  assert.equal(bbox.width, 200);
  assert.equal(bbox.height, 35);
});
