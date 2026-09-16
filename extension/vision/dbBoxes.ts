/**
 * DBNet-style heatmap → axis-aligned boxes. No original text, no OCR.
 * Keep in sync with scripts/test_phase2_screen_reader.mjs.
 */

export type LayoutKind = "text_block" | "widget";

export interface LayoutRegion {
  bbox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  confidence: number;
  kind: LayoutKind;
}

const BINARY_THRESHOLD = 0.3;
const BOX_SCORE_THRESHOLD = 0.45;
const MIN_HEATMAP_AREA = 40;
const MAX_BOXES = 40;
const UNCLIP = 0.06;

function kindForBox(width: number, height: number): LayoutKind {
  const ratio = width / Math.max(1, height);
  if (ratio >= 2.2) {
    return "text_block";
  }
  return "widget";
}

/**
 * Connected components on a [H,W] probability map, mapped back to source pixels.
 */
export function boxesFromHeatmap(
  prob: Float32Array,
  mapHeight: number,
  mapWidth: number,
  sourceWidth: number,
  sourceHeight: number,
): LayoutRegion[] {
  if (mapHeight < 1 || mapWidth < 1 || prob.length < mapHeight * mapWidth) {
    return [];
  }

  const visited = new Uint8Array(mapHeight * mapWidth);
  const scaleX = sourceWidth / mapWidth;
  const scaleY = sourceHeight / mapHeight;
  const regions: LayoutRegion[] = [];

  const idx = (y: number, x: number) => y * mapWidth + x;

  for (let y = 0; y < mapHeight; y += 1) {
    for (let x = 0; x < mapWidth; x += 1) {
      const start = idx(y, x);
      if (visited[start] || prob[start] < BINARY_THRESHOLD) {
        continue;
      }

      let minX = x;
      let minY = y;
      let maxX = x;
      let maxY = y;
      let area = 0;
      let scoreSum = 0;
      const queue = [start];
      visited[start] = 1;

      while (queue.length > 0) {
        const cur = queue.pop() as number;
        const cy = Math.floor(cur / mapWidth);
        const cx = cur % mapWidth;
        area += 1;
        scoreSum += prob[cur];
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;

        const neighbors = [
          cur - 1,
          cur + 1,
          cur - mapWidth,
          cur + mapWidth,
        ];
        for (const n of neighbors) {
          if (n < 0 || n >= visited.length || visited[n]) {
            continue;
          }
          const ny = Math.floor(n / mapWidth);
          const nx = n % mapWidth;
          if (Math.abs(ny - cy) + Math.abs(nx - cx) !== 1) {
            continue;
          }
          if (prob[n] < BINARY_THRESHOLD) {
            continue;
          }
          visited[n] = 1;
          queue.push(n);
        }
      }

      if (area < MIN_HEATMAP_AREA) {
        continue;
      }
      const confidence = scoreSum / area;
      if (confidence < BOX_SCORE_THRESHOLD) {
        continue;
      }

      const rawW = (maxX - minX + 1) * scaleX;
      const rawH = (maxY - minY + 1) * scaleY;
      const padX = rawW * UNCLIP;
      const padY = rawH * UNCLIP;
      const bx = minX * scaleX - padX;
      const by = minY * scaleY - padY;
      const bw = rawW + padX * 2;
      const bh = rawH + padY * 2;

      regions.push({
        bbox: { x: bx, y: by, width: bw, height: bh },
        confidence,
        kind: kindForBox(bw, bh),
      });
    }
  }

  regions.sort((a, b) => b.confidence - a.confidence);
  return regions.slice(0, MAX_BOXES);
}
