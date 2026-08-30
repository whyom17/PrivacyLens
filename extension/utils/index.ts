export { DEMO_CAPTURE_HINT, isDemoCaptureUrl } from "./origin";
export const DEMO_ORIGIN = "http://127.0.0.1:8080";

export function assertChromeOk(): void {
  const err = chrome.runtime.lastError;
  if (err?.message) {
    throw new Error(err.message);
  }
}
