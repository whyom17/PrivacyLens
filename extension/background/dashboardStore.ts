import {
  DASHBOARD_STORAGE_KEY,
  defaultDashboard,
  type DashboardSnapshot,
} from "../ui/dashboardTypes";

import { ext } from "../utils/browserApi";

export async function readDashboard(): Promise<DashboardSnapshot> {
  try {
    const stored = await ext.storage.session.get(DASHBOARD_STORAGE_KEY);
    const value = stored[DASHBOARD_STORAGE_KEY];
    if (!value || typeof value !== "object") {
      return defaultDashboard();
    }
    return { ...defaultDashboard(), ...(value as DashboardSnapshot) };
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Could not read dashboard state.";
    console.warn("[SecureLens dashboard]", message);
    return defaultDashboard();
  }
}

export async function publishDashboard(
  patch: Partial<DashboardSnapshot>,
): Promise<void> {
  try {
    const current = await readDashboard();
    const next: DashboardSnapshot = {
      ...current,
      ...patch,
      updatedAt: Date.now(),
    };
    await ext.storage.session.set({ [DASHBOARD_STORAGE_KEY]: next });
  } catch (caught) {
    const message =
      caught instanceof Error ? caught.message : "Could not write dashboard state.";
    console.warn("[SecureLens dashboard]", message);
  }
}

