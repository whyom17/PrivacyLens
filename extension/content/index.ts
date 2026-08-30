import { isDemoCaptureUrl } from "../utils/origin";

if (isDemoCaptureUrl(window.location.href)) {
  document.documentElement.dataset.privacylens = "ready";
}
