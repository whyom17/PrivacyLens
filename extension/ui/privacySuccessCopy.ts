/**
 * Judge-facing success copy is allowed only when the live inspector payload
 * actually lists face, password, and ID redactions and matches this client POST.
 * Keep in sync with scripts/test_phase7_demo_surface.mjs.
 */

export const PRIVACY_SUCCESS_COPY =
  "Task completed. Server never received password, ID, or face.";

export function inspectorHasRequiredRedactions(categories: readonly string[]): boolean {
  const set = new Set(categories);
  const hasId = set.has("id") || set.has("government_id");
  return set.has("face") && set.has("password") && hasId;
}

export function taskCompletedBanner(input: {
  loopCompleted: boolean;
  inspectorReceived: boolean;
  shaMatch: boolean | null;
  categories: readonly string[];
}): { kind: "privacy_ok" | "withheld" | "none"; text: string | null } {
  if (!input.loopCompleted) {
    return { kind: "none", text: null };
  }
  if (
    input.inspectorReceived &&
    input.shaMatch === true &&
    inspectorHasRequiredRedactions(input.categories)
  ) {
    return { kind: "privacy_ok", text: PRIVACY_SUCCESS_COPY };
  }
  if (!input.inspectorReceived) {
    return {
      kind: "withheld",
      text: "Task completed locally. Privacy claim withheld — inspector has no matching payload yet.",
    };
  }
  if (input.shaMatch !== true) {
    return {
      kind: "withheld",
      text: "Task completed locally. Privacy claim withheld — inspector SHA does not match this client POST.",
    };
  }
  return {
    kind: "withheld",
    text: "Task completed locally. Privacy claim withheld — last inspector payload is missing face, password, or ID redaction.",
  };
}
