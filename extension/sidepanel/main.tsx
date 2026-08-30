import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { SidePanel } from "./SidePanel";
import "../popup/popup.css";

const root = document.getElementById("root");
if (!root) {
  throw new Error("PrivacyLens side panel root missing");
}

createRoot(root).render(
  <StrictMode>
    <SidePanel />
  </StrictMode>,
);
