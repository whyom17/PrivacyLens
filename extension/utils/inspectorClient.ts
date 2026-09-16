import { DEFAULT_AGENT_SERVER } from "../network/sendAgentStep";

export type InspectorLast = {
  received: boolean;
  receivedAt: string | null;
  rawByteLength: number | null;
  sha256: string | null;
  imageDataUrl: string | null;
  task: string | null;
  redactionCount: number;
  redactionCategories: string[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function imageDataUrlFromBody(body: unknown): string | null {
  if (!isRecord(body) || !isRecord(body.context) || !isRecord(body.context.image)) {
    return null;
  }
  const mime = body.context.image.mime_type;
  const data = body.context.image.data_base64;
  if (typeof mime !== "string" || typeof data !== "string" || !data) {
    return null;
  }
  return `data:${mime};base64,${data}`;
}

export async function fetchServerHealth(
  origin: string = DEFAULT_AGENT_SERVER,
): Promise<boolean> {
  const base = origin.replace(/\/$/, "");
  try {
    const response = await fetch(`${base}/health`);
    if (!response.ok) {
      return false;
    }
    const parsed: unknown = await response.json();
    return isRecord(parsed) && parsed.status === "ok";
  } catch {
    return false;
  }
}

export async function fetchInspectorLast(
  origin: string = DEFAULT_AGENT_SERVER,
): Promise<InspectorLast> {
  const base = origin.replace(/\/$/, "");
  const empty: InspectorLast = {
    received: false,
    receivedAt: null,
    rawByteLength: null,
    sha256: null,
    imageDataUrl: null,
    task: null,
    redactionCount: 0,
    redactionCategories: [],
  };
  const response = await fetch(`${base}/api/inspector/last`);
  if (!response.ok) {
    throw new Error(`Inspector returned HTTP ${response.status}.`);
  }
  const parsed: unknown = await response.json();
  if (!isRecord(parsed) || parsed.received !== true) {
    return empty;
  }
  const body = parsed.body;
  let redactionCount = 0;
  const redactionCategories: string[] = [];
  if (isRecord(body) && isRecord(body.context) && Array.isArray(body.context.redactions)) {
    redactionCount = body.context.redactions.length;
    for (const region of body.context.redactions) {
      if (isRecord(region) && typeof region.category === "string") {
        redactionCategories.push(region.category);
      }
    }
  }
  return {
    received: true,
    receivedAt: typeof parsed.received_at === "string" ? parsed.received_at : null,
    rawByteLength:
      typeof parsed.raw_byte_length === "number" ? parsed.raw_byte_length : null,
    sha256: typeof parsed.sha256 === "string" ? parsed.sha256 : null,
    imageDataUrl: imageDataUrlFromBody(body),
    task:
      isRecord(body) && typeof body.task === "string" ? body.task : null,
    redactionCount,
    redactionCategories,
  };
}
