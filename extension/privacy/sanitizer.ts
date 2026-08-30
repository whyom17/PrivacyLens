import type { LocalCapture } from "../capture/localCapture";

/**
 * Phase 2 will produce SanitizedContext from a LocalCapture.
 * Pass-through of raw pixels is forbidden: this function never returns.
 */
export function sanitizeForNetwork(_capture: LocalCapture): never {
  throw new Error(
    "Sanitizer is not implemented until Phase 2. Raw capture pass-through is blocked.",
  );
}
