import type {
  OffscreenDetectFacesRequest,
  OffscreenIngestRequest,
  OffscreenPingRequest,
  OffscreenSanitizeRequest,
  OffscreenWarmModelsRequest,
} from "./messages";

/** SW ↔ offscreen only. Content scripts cannot see this channel. */
export const OFFSCREEN_CHANNEL = "privacylens-offscreen-v1";

export type OffscreenRpcRequest =
  | OffscreenPingRequest
  | OffscreenIngestRequest
  | OffscreenSanitizeRequest
  | OffscreenDetectFacesRequest
  | OffscreenWarmModelsRequest;

export type OffscreenEnvelope = {
  id: string;
  payload: OffscreenRpcRequest;
};

export type OffscreenReply = {
  id: string;
  result: unknown;
};

export function isOffscreenEnvelope(
  data: unknown,
): data is OffscreenEnvelope {
  return (
    typeof data === "object" &&
    data !== null &&
    "id" in data &&
    "payload" in data &&
    typeof (data as OffscreenEnvelope).id === "string"
  );
}

export function isOffscreenReply(data: unknown): data is OffscreenReply {
  return (
    typeof data === "object" &&
    data !== null &&
    "id" in data &&
    "result" in data &&
    typeof (data as OffscreenReply).id === "string"
  );
}
