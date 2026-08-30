import type { SanitizedContextPayload } from "../schemas/contracts";

declare const sanitizedBrand: unique symbol;

/**
 * Opaque branded context. Only the Phase 2 sanitizer may construct this.
 * `network/` accepts this type and must not import Canvas or ImageData.
 */
export class SanitizedContext {
  readonly [sanitizedBrand] = true as const;

  private constructor(readonly payload: SanitizedContextPayload) {}

  toPayload(): SanitizedContextPayload {
    return this.payload;
  }
}
