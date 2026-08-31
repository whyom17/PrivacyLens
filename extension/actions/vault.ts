/** Demo-only local profile. Secrets stay in extension storage, never on the wire. */

export type DemoVault = {
  name: string;
  employeeId: string;
  email: string;
  phone: string;
  password: string;
  amount: string;
  reason: string;
  category: string;
};

export const DEMO_VAULT_STORAGE_KEY = "privacylens.demoVault";

export const DEFAULT_DEMO_VAULT: DemoVault = {
  name: "A. Demo User",
  employeeId: "ISRO-DEMO-0001",
  email: "demo.employee@isro.example",
  phone: "+91 00000 00000",
  password: "demo-not-a-real-password",
  amount: "12500",
  reason: "Conference travel (demo)",
  category: "Conference",
};

const TARGET_TO_VAULT: Record<string, keyof DemoVault> = {
  "employee-name": "name",
  "employee-id": "employeeId",
  "employee-email": "email",
  "employee-phone": "phone",
  "portal-password": "password",
  "claim-amount": "amount",
  "claim-reason": "reason",
  "claim-category": "category",
};

export function vaultKeyForTarget(target: string): keyof DemoVault | null {
  return TARGET_TO_VAULT[target] ?? null;
}

function isVault(value: unknown): value is DemoVault {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.employeeId === "string" &&
    typeof record.email === "string" &&
    typeof record.phone === "string" &&
    typeof record.password === "string" &&
    typeof record.amount === "string" &&
    typeof record.reason === "string" &&
    typeof record.category === "string"
  );
}

export async function seedDemoVaultIfMissing(): Promise<void> {
  const stored = await chrome.storage.local.get(DEMO_VAULT_STORAGE_KEY);
  if (isVault(stored[DEMO_VAULT_STORAGE_KEY])) {
    return;
  }
  await chrome.storage.local.set({
    [DEMO_VAULT_STORAGE_KEY]: DEFAULT_DEMO_VAULT,
  });
}

export async function readDemoVault(): Promise<DemoVault> {
  const stored = await chrome.storage.local.get(DEMO_VAULT_STORAGE_KEY);
  const value = stored[DEMO_VAULT_STORAGE_KEY];
  if (isVault(value)) {
    return value;
  }
  await seedDemoVaultIfMissing();
  return DEFAULT_DEMO_VAULT;
}

export function vaultValueForTarget(
  vault: DemoVault,
  target: string,
): string | null {
  const key = vaultKeyForTarget(target);
  if (!key) {
    return null;
  }
  return vault[key];
}
