type OverlayKind = "confirm" | "prompt";

let active: { host: HTMLDivElement; kind: OverlayKind } | null = null;

function removeOverlay(): void {
  if (!active) {
    return;
  }
  active.host.remove();
  active = null;
}

function attachPanel(): { host: HTMLDivElement; shadow: ShadowRoot } {
  removeOverlay();
  const host = document.createElement("div");
  host.setAttribute("data-pl-overlay", "1");
  host.style.position = "fixed";
  host.style.inset = "0";
  host.style.zIndex = "2147483646";
  host.style.pointerEvents = "none";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = `
    .wrap {
      pointer-events: auto;
      position: fixed;
      left: 16px;
      right: 16px;
      top: 16px;
      bottom: auto;
      max-width: 480px;
      margin: 0 auto;
      background: #0b1220;
      color: #e8eef8;
      border: 1px solid #3d8bfd;
      border-radius: 10px;
      padding: 14px 16px;
      font: 14px/1.4 "Segoe UI", system-ui, sans-serif;
      box-shadow: 0 8px 32px rgba(0,0,0,0.35);
    }
    .title { font-weight: 700; margin: 0 0 6px; }
    .body { margin: 0 0 12px; color: #9aa8bd; font-size: 13px; }
    .row { display: flex; gap: 8px; justify-content: flex-end; }
    button, input { font: inherit; }
    input {
      width: 100%;
      margin: 0 0 12px;
      padding: 8px 10px;
      border-radius: 6px;
      border: 1px solid #243049;
      background: #121a2b;
      color: #e8eef8;
    }
    button {
      padding: 8px 12px;
      border-radius: 6px;
      border: 0;
      cursor: pointer;
      font-weight: 600;
    }
    .ok { background: #3d8bfd; color: #fff; }
    .cancel { background: #1a2f4d; color: #e8eef8; border: 1px solid #243049; }
  `;
  shadow.append(style);
  document.documentElement.append(host);
  active = { host, kind: "confirm" };
  return { host, shadow };
}

export function promptHighRiskConfirm(): Promise<boolean> {
  return new Promise((resolve) => {
    const { shadow } = attachPanel();
    if (active) {
      active.kind = "confirm";
    }
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.innerHTML = `
      <p class="title">Confirm high-risk action</p>
      <p class="body">Submit this reimbursement claim? PrivacyLens will click locally. The server never receives the password or other secrets.</p>
      <div class="row">
        <button type="button" class="cancel">Cancel</button>
        <button type="button" class="ok">Confirm Submit</button>
      </div>
    `;
    shadow.append(wrap);
    const finish = (value: boolean) => {
      removeOverlay();
      resolve(value);
    };
    wrap.querySelector(".ok")?.addEventListener("click", () => finish(true));
    wrap.querySelector(".cancel")?.addEventListener("click", () => finish(false));
  });
}

export function promptLocalValue(safeLabel: string): Promise<string | null> {
  return new Promise((resolve) => {
    const { shadow } = attachPanel();
    if (active) {
      active.kind = "prompt";
    }
    const wrap = document.createElement("div");
    wrap.className = "wrap";
    wrap.innerHTML = `
      <p class="title">Value stays on this device</p>
      <p class="body"></p>
      <input type="text" autocomplete="off" />
      <div class="row">
        <button type="button" class="cancel">Cancel</button>
        <button type="button" class="ok">Apply locally</button>
      </div>
    `;
    const body = wrap.querySelector(".body");
    if (body) {
      body.textContent = `Enter a value for ${safeLabel}. It is typed locally and is not sent to the agent server.`;
    }
    shadow.append(wrap);
    const input = wrap.querySelector("input");
    const finish = (value: string | null) => {
      removeOverlay();
      resolve(value);
    };
    wrap.querySelector(".ok")?.addEventListener("click", () => {
      const typed = input instanceof HTMLInputElement ? input.value : "";
      finish(typed);
    });
    wrap.querySelector(".cancel")?.addEventListener("click", () => finish(null));
  });
}
