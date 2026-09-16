/**
 * Shared wire contracts. Keep in sync with server/schemas/contracts.py.
 * RedactionRegion never includes originalText. Category chips on the image
 * are short tags (FACE, PASSWORD, …), not original strings.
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
  | "secret"
  | "email"
  | "phone"
  | "id"
  | "name"
  | "address"
  | "payment_data"
  | "government_id"
  | "credential"
  | "authentication_token"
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
  source?: "dom" | "regex" | "vision" | "ner" | "checksum";
  confidence?: number;
}

export interface TokenMetadata {
  token_id: string;
  category: RedactionCategory;
  scope: "session" | "tab" | "origin";
}

export interface UiElement {
  id: string;
  role: UiElementRole;
  label: string;
  bbox: BBox;
  /** Nearest heading / section id for page hierarchy. Never a secret. */
  group?: string;
  /** Current non-secret select/checkbox value already visible on the page. */
  selected?: string;
  disabled?: boolean;
  invalid?: boolean;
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
  version?: string;
  session_id?: string;
  image: SanitizedImage;
  elements: readonly UiElement[];
  redactions: readonly RedactionRegion[];
  tokens?: readonly TokenMetadata[];
  page_url: string;
  viewport: Viewport;
}

export interface AgentAction {
  type: ActionType;
  target: string | null;
  value_source: ValueSource | null;
  value_placeholder: string | null;
  value?: string | null;
  token_id?: string | null;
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

