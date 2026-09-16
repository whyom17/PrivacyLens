/**
 * Promise-based WebExtension API.
 * Chrome MV3 exposes promises on `chrome.*`. Firefox's `chrome.*` is mostly
 * callback-based; native `browser.*` is the promise API we want there.
 */

type Ext = typeof chrome;

function hasGetBrowserInfo(
  runtime: Ext["runtime"],
): runtime is Ext["runtime"] & {
  getBrowserInfo: () => Promise<{ name: string }>;
} {
  return (
    "getBrowserInfo" in runtime &&
    typeof (runtime as { getBrowserInfo?: unknown }).getBrowserInfo ===
      "function"
  );
}

export function extensionApi(): Ext {
  const g = globalThis as typeof globalThis & {
    browser?: Ext;
    chrome?: Ext;
  };
  if (g.browser?.runtime?.id) {
    return g.browser;
  }
  if (g.chrome?.runtime?.id) {
    return g.chrome;
  }
  throw new Error("WebExtension APIs are unavailable.");
}

export const ext: Ext = new Proxy({} as Ext, {
  get(_target, prop, receiver) {
    return Reflect.get(extensionApi(), prop, receiver);
  },
});

export function isGeckoRuntime(): boolean {
  try {
    return hasGetBrowserInfo(extensionApi().runtime);
  } catch {
    return false;
  }
}

/** Firefox has no chrome.offscreen; inference runs in the background page. */
export function supportsOffscreenDocument(): boolean {
  try {
    const api = extensionApi() as Ext & {
      offscreen?: { createDocument?: unknown };
    };
    return typeof api.offscreen?.createDocument === "function";
  } catch {
    return false;
  }
}

export function inferenceReloadHint(): string {
  return isGeckoRuntime()
    ? "Reload SecureLens in about:debugging#/runtime/this-firefox."
    : "Reload SecureLens on chrome://extensions.";
}

export function lastErrorMessage(): string | undefined {
  try {
    return extensionApi().runtime.lastError?.message;
  } catch {
    return undefined;
  }
}

export function sendRuntimeMessage<T>(message: object): Promise<T> {
  const api = extensionApi();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (errorMessage: string | undefined, response: T | undefined) => {
      if (settled) {
        return;
      }
      settled = true;
      if (errorMessage) {
        reject(new Error(errorMessage));
        return;
      }
      if (response === undefined) {
        reject(new Error("No response. Reload the SecureLens extension."));
        return;
      }
      resolve(response);
    };
    const maybe = api.runtime.sendMessage(
      message,
      (response: T | undefined) => {
        finish(lastErrorMessage(), response);
      },
    ) as Promise<T> | void;
    if (maybe && typeof maybe.then === "function") {
      void maybe.then(
        (response) => finish(undefined, response),
        (caught: unknown) =>
          finish(
            caught instanceof Error ? caught.message : String(caught),
            undefined,
          ),
      );
    }
  });
}

export async function openSidebarOrPanel(): Promise<void> {
  const api = extensionApi() as Ext & {
    sidebarAction?: { open: () => Promise<void> | void };
  };
  if (api.sidebarAction?.open) {
    await api.sidebarAction.open();
    return;
  }
  if (api.sidePanel?.open) {
    const win = await api.windows.getCurrent();
    if (win.id === undefined) {
      throw new Error("Could not open the side panel (no window id).");
    }
    await api.sidePanel.open({ windowId: win.id });
    return;
  }
  throw new Error("Sidebar is not available in this browser.");
}
