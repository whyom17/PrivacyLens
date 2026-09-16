import type { SanitizedContextPayload } from "../schemas/contracts";

/**
 * Compile-time brand only. A runtime `unique symbol` class field is rewritten
 * by Vite/esbuild minify into a free identifier (`sanitizedBrand is not defined`),
 * which crashes the offscreen document and drops its message listener.
 */
declare const sanitizedBrand: unique symbol;

/**
 * Opaque branded context. Only the Phase 2 sanitizer may construct this.
 * `network/` accepts this type and must not import Canvas or ImageData.
 */
export class SanitizedContext {
  declare readonly [sanitizedBrand]: true;
  readonly payload: SanitizedContextPayload;

  private constructor(payload: SanitizedContextPayload) {
    this.payload = payload;
  }

  /** Only `privacy/sanitizer` may call this after redaction succeeds. */
  static fromPayload(payload: SanitizedContextPayload): SanitizedContext {
    if (!payload.image?.data_base64) {
      throw new Error("SanitizedContext refused an empty image payload.");
    }
    if (!payload.redactions) {
      throw new Error("SanitizedContext requires a redactions array.");
    }
    return new SanitizedContext(payload);
  }

  toPayload(): SanitizedContextPayload {
    return this.payload;
  }
}
