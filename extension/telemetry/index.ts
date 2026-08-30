/** Local-only timings. Never log page content or secret strings. */

export interface StepTimings {
  captureMs?: number;
  visionMs?: number;
  piiMs?: number;
  redactionMs?: number;
  networkMs?: number;
  executeMs?: number;
}

export function emptyTimings(): StepTimings {
  return {};
}
