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

/**
 * Score visual context preservation for a page.
 * @param {Array<string>} gtControls Ground-truth non-sensitive control selectors/ids.
 * @param {Array<string>} gtLabels Ground-truth non-sensitive labels/headings.
 * @param {Array<object>} sanitizedElements Elements returned in SanitizedContext.elements[].
 * @param {Array<object>} redactionRegions Redaction regions in SanitizedContext.redactions[].
 * @param {string|null} primaryActionId ID of the page's primary action button.
 */
export function scoreVisualContext(
  gtControls,
  gtLabels,
  sanitizedElements,
  redactionRegions,
  primaryActionId,
) {
  let retainedControls = 0;
  for (const ctrlId of gtControls) {
    if (sanitizedElements.some((el) => el.id === ctrlId || el.label.includes(ctrlId))) {
      retainedControls++;
    }
  }
  const controlRetentionRate = gtControls.length > 0 ? retainedControls / gtControls.length : 1.0;

  let retainedLabels = 0;
  for (const lbl of gtLabels) {
    if (sanitizedElements.some((el) => el.label.toLowerCase().includes(lbl.toLowerCase()))) {
      retainedLabels++;
    }
  }
  const labelRetentionRate = gtLabels.length > 0 ? retainedLabels / gtLabels.length : 1.0;

  const primaryActionFound = primaryActionId
    ? sanitizedElements.some(
        (el) =>
          (el.id === primaryActionId ||
            el.label.includes("Submit") ||
            el.label.includes("Confirm") ||
            el.label.includes("Continue") ||
            el.label.includes("Export") ||
            el.label.includes("Read")) &&
          el.role === "button",
      )
    : true;

  let primaryActionObscured = false;
  if (primaryActionId) {
    const actionEl = sanitizedElements.find((el) => el.id === primaryActionId);
    if (actionEl) {
      for (const red of redactionRegions) {
        if (iou(actionEl.bbox, red.bbox) > 0.5) {
          primaryActionObscured = true;
          break;
        }
      }
    }
  }

  const hierarchyScore = (primaryActionFound ? 0.5 : 0.0) + (!primaryActionObscured ? 0.5 : 0.0);

  const contextPreservationScore =
    0.4 * controlRetentionRate + 0.3 * labelRetentionRate + 0.3 * hierarchyScore;

  return {
    controlRetentionRate,
    labelRetentionRate,
    hierarchyScore,
    contextPreservationScore,
    primaryActionFound,
    primaryActionObscured,
    totalGtControls: gtControls.length,
    retainedControls,
    totalGtLabels: gtLabels.length,
    retainedLabels,
  };
}

/**
 * Score Redaction Precision for a page.
 * @param {Array<object>} groundTruthPii Ground truth PII elements [{selector, category, bbox}]
 * @param {Array<object>} redactionRegions Redaction regions from extension SanitizedContext [{bbox, category}]
 * @param {Array<object>} groundTruthPreservedControls Controls that must stay unredacted [{selector, id, bbox}]
 */
export function scoreRedactionPrecision(
  groundTruthPii,
  redactionRegions,
  groundTruthPreservedControls,
) {
  let targetHits = 0;
  for (const gt of groundTruthPii) {
    if (!gt.bbox) continue;
    const isCovered = redactionRegions.some((red) => {
      const interIoU = iou(gt.bbox, red.bbox);
      if (interIoU >= 0.15) return true;
      const centerX = gt.bbox.x + gt.bbox.width / 2;
      const centerY = gt.bbox.y + gt.bbox.height / 2;
      return (
        centerX >= red.bbox.x &&
        centerX <= red.bbox.x + red.bbox.width &&
        centerY >= red.bbox.y &&
        centerY <= red.bbox.y + red.bbox.height
      );
    });
    if (isCovered) targetHits++;
  }
  const targetCoverageRate = groundTruthPii.length > 0 ? targetHits / groundTruthPii.length : 1.0;

  let totalRedactedArea = 0;
  let totalIntersectionArea = 0;

  for (const red of redactionRegions) {
    const rArea = red.bbox.width * red.bbox.height;
    totalRedactedArea += rArea;

    for (const gt of groundTruthPii) {
      if (!gt.bbox) continue;
      const x1 = Math.max(red.bbox.x, gt.bbox.x);
      const y1 = Math.max(red.bbox.y, gt.bbox.y);
      const x2 = Math.min(red.bbox.x + red.bbox.width, gt.bbox.x + gt.bbox.width);
      const y2 = Math.min(red.bbox.y + red.bbox.height, gt.bbox.y + gt.bbox.height);
      const interW = Math.max(0, x2 - x1);
      const interH = Math.max(0, y2 - y1);
      totalIntersectionArea += interW * interH;
    }
  }

  const tightnessScore =
    totalRedactedArea > 0
      ? Math.min(1.0, totalIntersectionArea / totalRedactedArea)
      : 1.0;

  let preservedCount = 0;
  let overRedactCount = 0;
  for (const ctrl of groundTruthPreservedControls) {
    if (!ctrl.bbox) continue;
    const obscured = redactionRegions.some((red) => {
      return iou(ctrl.bbox, red.bbox) >= 0.3;
    });
    if (!obscured) {
      preservedCount++;
    } else {
      overRedactCount++;
    }
  }
  const controlPreservationRate =
    groundTruthPreservedControls.length > 0
      ? preservedCount / groundTruthPreservedControls.length
      : 1.0;

  const overallPrecisionScore =
    0.4 * targetCoverageRate + 0.3 * tightnessScore + 0.3 * controlPreservationRate;

  return {
    targetCoverageRate,
    tightnessScore,
    controlPreservationRate,
    overallPrecisionScore,
    totalGtPii: groundTruthPii.length,
    targetHits,
    totalPreservedControls: groundTruthPreservedControls.length,
    preservedCount,
    overRedactCount,
    totalRedactedArea,
    totalIntersectionArea,
  };
}


