/** Pure scoring helpers — no browser/Playwright dependency, easy to eyeball. */

export function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter <= 0) {
    return 0;
  }
  const areaA = a.width * a.height;
  const areaB = b.width * b.height;
  return inter / (areaA + areaB - inter);
}

/**
 * Greedy 1:1 matching within a single category by descending IoU.
 * Returns { matches: [{gt, det, iou}], unmatchedGt, unmatchedDet }.
 */
function matchCategory(gtList, detList, threshold) {
  const pairs = [];
  for (const gt of gtList) {
    for (const det of detList) {
      const score = iou(gt.bbox, det.bbox);
      if (score >= threshold) {
        pairs.push({ gt, det, iou: score });
      }
    }
  }
  pairs.sort((a, b) => b.iou - a.iou);

  const usedGt = new Set();
  const usedDet = new Set();
  const matches = [];
  for (const pair of pairs) {
    if (usedGt.has(pair.gt) || usedDet.has(pair.det)) {
      continue;
    }
    usedGt.add(pair.gt);
    usedDet.add(pair.det);
    matches.push(pair);
  }
  return {
    matches,
    unmatchedGt: gtList.filter((g) => !usedGt.has(g)),
    unmatchedDet: detList.filter((d) => !usedDet.has(d)),
  };
}

/**
 * Score one page's PII detections against ground truth.
 * groundTruth: [{selector, category, bbox}]
 * detections: [{category, bbox}] (redactions from the extension)
 */
export function scorePiiDetection(groundTruth, detections, iouThreshold = 0.3) {
  const categories = new Set([
    ...groundTruth.map((g) => g.category),
    ...detections.map((d) => d.category),
  ]);

  let tp = 0;
  let fp = 0;
  let fn = 0;
  const ious = [];
  const misses = [];
  const extras = [];

  for (const category of categories) {
    const gtList = groundTruth.filter((g) => g.category === category);
    const detList = detections.filter((d) => d.category === category);
    const { matches, unmatchedGt, unmatchedDet } = matchCategory(
      gtList,
      detList,
      iouThreshold,
    );
    tp += matches.length;
    fp += unmatchedDet.length;
    fn += unmatchedGt.length;
    for (const m of matches) {
      ious.push(m.iou);
    }
    for (const g of unmatchedGt) {
      misses.push({ selector: g.selector, category: g.category });
    }
    for (const d of unmatchedDet) {
      extras.push({ category: d.category, bbox: d.bbox });
    }
  }

  return { tp, fp, fn, ious, misses, extras };
}

export function precisionRecallF1(tp, fp, fn) {
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = tp + fn > 0 ? tp / (tp + fn) : null;
  const f1 =
    precision !== null && recall !== null && precision + recall > 0
      ? (2 * precision * recall) / (precision + recall)
      : null;
  return { precision, recall, f1 };
}

export function mean(values) {
  if (values.length === 0) {
    return null;
  }
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}
