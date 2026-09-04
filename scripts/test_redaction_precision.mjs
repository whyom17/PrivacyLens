import assert from "node:assert/strict";

function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) return 0;
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return inter / (areaA + areaB - inter);
}

function clampBBox(box, width, height) {
  const x = Math.max(0, Math.min(width, box.x));
  const y = Math.max(0, Math.min(height, box.y));
  const right = Math.max(0, Math.min(width, box.x + box.width));
  const bottom = Math.max(0, Math.min(height, box.y + box.height));
  const w = right - x;
  const h = bottom - y;
  if (w < 1 || h < 1) return null;
  return { x, y, width: w, height: h };
}

function fuseDetections(regions, imageWidth, imageHeight) {
  const merged = [];
  const sorted = [...regions].sort((a, b) => b.confidence - a.confidence);

  for (const region of sorted) {
    const clamped = clampBBox(region.bbox, imageWidth, imageHeight);
    if (!clamped) continue;
    const candidate = { ...region, bbox: clamped };
    let absorbed = false;
    for (let i = 0; i < merged.length; i += 1) {
      const existing = merged[i];
      if (existing.category !== candidate.category) continue;
      if (iou(existing.bbox, candidate.bbox) < 0.45) continue;
      const x1 = Math.min(existing.bbox.x, candidate.bbox.x);
      const y1 = Math.min(existing.bbox.y, candidate.bbox.y);
      const x2 = Math.max(existing.bbox.x + existing.bbox.width, candidate.bbox.x + candidate.bbox.width);
      const y2 = Math.max(existing.bbox.y + existing.bbox.height, candidate.bbox.y + candidate.bbox.height);
      merged[i] = {
        category: existing.category,
        method: existing.method,
        source: existing.source === "vision" || candidate.source === "vision" ? "vision" : existing.source,
        confidence: Math.max(existing.confidence, candidate.confidence),
        bbox: { x: x1, y: y1, width: x2 - x1, height: y2 - y1 },
      };
      absorbed = true;
      break;
    }
    if (!absorbed) merged.push(candidate);
  }
  return merged;
}

function protectSubmitControl(regions, submit) {
  if (!submit) return regions;
  return regions.filter((region) => {
    if (region.category === "password" || region.category === "secret") return true;
    const overlap = iou(region.bbox, submit);
    if (overlap >= 0.35) return false;
    const coversCenter =
      region.bbox.x <= submit.x + submit.width / 2 &&
      region.bbox.x + region.bbox.width >= submit.x + submit.width / 2 &&
      region.bbox.y <= submit.y + submit.height / 2 &&
      region.bbox.y + region.bbox.height >= submit.y + submit.height / 2;
    return !coversCenter;
  });
}

console.log("Running Redaction Precision & Fusion unit tests...");

// 1. Fusion IoU Threshold (0.45) Test
const reg1 = {
  category: "email",
  method: "mask",
  confidence: 0.9,
  source: "regex",
  bbox: { x: 10, y: 10, width: 100, height: 20 },
};

const reg2 = {
  category: "email",
  method: "mask",
  confidence: 0.85,
  source: "regex",
  bbox: { x: 10, y: 40, width: 100, height: 20 },
};

const fusedSeparate = fuseDetections([reg1, reg2], 1280, 1600);
assert.equal(fusedSeparate.length, 2, "Separate adjacent fields should NOT be merged into a single block");
console.log("  ✅ Test Case 1 passed: Adjacent separate fields remain distinct");

// Heavily overlapping detection (vision + DOM match on same box)
const reg3 = {
  category: "email",
  method: "mask",
  confidence: 0.95,
  source: "dom",
  bbox: { x: 12, y: 11, width: 98, height: 19 },
};

const fusedOverlap = fuseDetections([reg1, reg3], 1280, 1600);
assert.equal(fusedOverlap.length, 1, "High-overlap detections on same field should fuse into one bounding box");
console.log("  ✅ Test Case 2 passed: Same-field detections fuse into single tight box");

// 2. Control Protection Test
const submitBBox = { x: 500, y: 800, width: 120, height: 40 };

const safeRedaction = {
  category: "email",
  method: "mask",
  confidence: 0.9,
  source: "regex",
  bbox: { x: 50, y: 100, width: 150, height: 25 },
};

const accidentalOverlapRedaction = {
  category: "email",
  method: "mask",
  confidence: 0.8,
  source: "regex",
  bbox: { x: 490, y: 790, width: 140, height: 60 },
};

const protectedResults = protectSubmitControl(
  [safeRedaction, accidentalOverlapRedaction],
  submitBBox
);

assert.equal(protectedResults.length, 1, "Accidental redaction obscuring Submit control should be filtered out");
assert.deepEqual(protectedResults[0], safeRedaction, "Non-overlapping redaction should be preserved");
console.log("  ✅ Test Case 3 passed: Primary submit control is shielded from over-redaction");

console.log("\nAll Redaction Precision unit tests passed! ✨");
