import type { DetectionRegion, DomScanResult } from "../vision/types";

export interface CachedPipelineResult {
  fingerprint: string;
  fusedDetections: DetectionRegion[];
  pageUrl: string;
  viewportWidth: number;
  viewportHeight: number;
  timestamp: number;
}

/**
 * In-memory pipeline cache for repeating captures on identical DOM/viewport state.
 * Reduces redundant DOM/Vision processing cycles when the user/agent is idle
 * or re-scanning the same tab.
 */
class PipelineCache {
  private cache: CachedPipelineResult | null = null;
  private readonly maxTtlMs = 15000; // 15s TTL

  /**
   * Generates a fast fingerprint string representing the current page state.
   */
  public computeFingerprint(dom: DomScanResult): string {
    const elIds = dom.elements.map((el) => `${el.id}:${el.role}`).join("|");
    const detSummary = dom.detections
      .map(
        (d) =>
          `${d.category}:${Math.round(d.bbox.x)},${Math.round(d.bbox.y)},${Math.round(d.bbox.width)},${Math.round(d.bbox.height)}`,
      )
      .join(";");
    return `${dom.pageUrl}#${Math.round(dom.viewportCss.width)}x${Math.round(dom.viewportCss.height)}#${elIds}#${detSummary}`;
  }

  public get(dom: DomScanResult): CachedPipelineResult | null {
    if (!this.cache) return null;
    const now = performance.now();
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

  public set(dom: DomScanResult, fusedDetections: DetectionRegion[]): void {
    const fingerprint = this.computeFingerprint(dom);
    this.cache = {
      fingerprint,
      fusedDetections: [...fusedDetections],
      pageUrl: dom.pageUrl,
      viewportWidth: dom.viewportCss.width,
      viewportHeight: dom.viewportCss.height,
      timestamp: performance.now(),
    };
  }

  public clear(): void {
    this.cache = null;
  }
}

export const pipelineCache = new PipelineCache();
