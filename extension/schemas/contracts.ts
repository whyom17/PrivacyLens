/**
 * Shared wire contracts. Keep in sync with server/schemas/contracts.py.
 * RedactionRegion never includes originalText.
 */

export type ActionType =
  | "click"
  | "scroll"
  | "type"
  | "select"
  | "navigate"
  | "wait"
  | "done";

export type ValueSource = "local_vault" | "user_prompt" | "existing_value";

export type RedactionCategory =
  | "face"
  | "password"
  | "email"
  | "phone"
  | "id"
  | "name"
  | "other_pii";

export type RedactionMethod = "blackout" | "blur" | "mask";

export type UiElementRole =
  | "button"
  | "input"
  | "select"
  | "link"
  | "heading"
  | "other";

export type ImageMimeType = "image/png" | "image/jpeg";

export interface BBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RedactionRegion {
  id: string;
  category: RedactionCategory;
  bbox: BBox;
  method: RedactionMethod;
}

export interface UiElement {
  id: string;
  role: UiElementRole;
  label: string;
  bbox: BBox;
}

export interface SanitizedImage {
  mime_type: ImageMimeType;
  data_base64: string;
}

export interface Viewport {
  width: number;
  height: number;
}

/** JSON body that matches the Python SanitizedContext model. */
export interface SanitizedContextPayload {
  image: SanitizedImage;
  elements: readonly UiElement[];
  redactions: readonly RedactionRegion[];
  page_url: string;
  viewport: Viewport;
}

export interface AgentAction {
  type: ActionType;
  target: string | null;
  value_source: ValueSource | null;
  value_placeholder: string | null;
  value?: string | null;
}

export interface AgentStepRequest {
  task: string;
  context: SanitizedContextPayload;
  step_index: number;
}

export interface AgentStepResponse {
  action: AgentAction;
  confidence: number;
  rationale: string;
}
