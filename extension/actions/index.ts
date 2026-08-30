/** Phase 4: validate + execute allowlisted actions locally. */

export const ALLOWED_ACTIONS = [
  "click",
  "scroll",
  "type",
  "select",
  "navigate",
  "wait",
  "done",
] as const;
