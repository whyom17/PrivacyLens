/**
 * Merge on-device layout boxes into non-secret UI metadata.
 * Never invent clickable DOM ids that execute() could trust blindly:
 * extra rows use vis-* ids and role "other".
 * Keep in sync with scripts/test_phase2_screen_reader.mjs.
 */

import type { BBox, UiElement } from "../schemas/contracts";
import type { LayoutRegion } from "../vision/dbBoxes";
import { clampBBox, iou } from "./detectCommon";

const MATCH_IOU = 0.28;
const SUBMIT_IOU = 0.3;
const MAX_EXTRA = 24;

function overlapsSubmit(box: BBox, submit: BBox | null): boolean {
  if (!submit) {
    return false;
  }
  if (iou(box, submit) >= SUBMIT_IOU) {
    return true;
  }
  const cx = submit.x + submit.width / 2;
  const cy = submit.y + submit.height / 2;
  return (
    box.x <= cx &&
    box.x + box.width >= cx &&
    box.y <= cy &&
    box.y + box.height >= cy
  );
}

/**
 * DOM elements first. Unmatched visual text/widget boxes become role=other.
 */
export function mergeVisualLayout(
  elements: UiElement[],
  layout: LayoutRegion[],
  submit: BBox | null,
  imageWidth: number,
  imageHeight: number,
): UiElement[] {
  const extra: UiElement[] = [];
  let visIndex = 0;

  for (const region of layout) {
    const clamped = clampBBox(region.bbox, imageWidth, imageHeight);
    if (!clamped) {
      continue;
    }
    if (overlapsSubmit(clamped, submit)) {
      continue;
    }
    const matched = elements.some((el) => iou(el.bbox, clamped) >= MATCH_IOU);
    if (matched) {
      continue;
    }
    extra.push({
      id: `vis-${region.kind}-${visIndex}`,
      role: "other",
      label: region.kind === "widget" ? "control" : "text",
      bbox: {
        x: Math.round(clamped.x),
        y: Math.round(clamped.y),
        width: Math.round(clamped.width),
        height: Math.round(clamped.height),
      },
    });
    visIndex += 1;
    if (extra.length >= MAX_EXTRA) {
      break;
    }
  }

  return [...elements, ...extra];
}
