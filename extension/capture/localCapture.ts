/**
 * Unsanitized tab capture. Must not be passed to network/sendAgentStep.
 * Preview bytes stay in extension memory / popup DOM only.
 */
export type LocalCapture = {
  readonly kind: "unsanitized_local_capture";
  readonly previewDataUrl: string;
  readonly width: number;
  readonly height: number;
  readonly captureMs: number;
};
