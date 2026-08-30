const DEMO_HOSTS = new Set(["127.0.0.1", "localhost"]);
const DEMO_PORT = "8080";

export function isDemoCaptureUrl(url: string | undefined): boolean {
  if (!url) {
    return false;
  }
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "http:" &&
      DEMO_HOSTS.has(parsed.hostname) &&
      parsed.port === DEMO_PORT
    );
  } catch {
    return false;
  }
}

export const DEMO_CAPTURE_HINT =
  "Open the mock portal at http://127.0.0.1:8080 (or localhost:8080), then capture again.";
