import { defineManifest } from "@crxjs/vite-plugin";

/** Chrome MV3. */
export default defineManifest({
  manifest_version: 3,
  name: "SecureLens",
  version: "0.0.1",
  description:
    "On-device visual perception & PII redaction for lightweight browser agents.",
  action: {
    default_title: "SecureLens",
    default_popup: "popup/index.html",
    default_icon: {
      "16": "icons/icon16.png",
      "32": "icons/icon32.png",
      "48": "icons/icon48.png",
      "128": "icons/icon128.png",
    },
  },
  icons: {
    "16": "icons/icon16.png",
    "32": "icons/icon32.png",
    "48": "icons/icon48.png",
    "128": "icons/icon128.png",
  },
  side_panel: {
    default_path: "sidepanel/index.html",
  },
  background: {
    service_worker: "background/service-worker.ts",
    type: "module",
  },
  content_scripts: [
    {
      matches: ["http://127.0.0.1:8080/*", "http://localhost:8080/*"],
      js: ["content/index.ts"],
      run_at: "document_idle",
    },
  ],
  permissions: [
    "sidePanel",
    "storage",
    "offscreen",
    "activeTab",
    "scripting",
  ],
  host_permissions: [
    "http://127.0.0.1:8080/*",
    "http://localhost:8080/*",
    "http://127.0.0.1:8000/*",
    "http://localhost:8000/*",
  ],
  // MediaPipe BlazeFace + ONNX Runtime Web compile WASM in the offscreen document.
  // MV3 allows wasm-unsafe-eval; it does not allow general unsafe-eval.
  content_security_policy: {
    extension_pages:
      "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
  },
});
