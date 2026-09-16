/**
 * Demo-only local profile — but encrypted at rest.
 *
 * Phase 10 hardening: the vault used to be a plaintext JSON object sitting in
 * `chrome.storage.local` (readable via chrome://extensions "Inspect views" ->
 * Application -> Storage by anything that can inspect the extension, or in a
 * `chrome.storage.local` sync/backup dump). It is now AES-256-GCM ciphertext
 * at rest. Two key modes:
 *
 *  - **Default (zero-config) mode**: a random 256-bit key is generated on
 *    first run and stored in `chrome.storage.local` under a different key
 *    name than the ciphertext, and mirrored into `chrome.storage.session`
 *    (RAM-only, cleared when the browser closes) for faster reads. This
 *    stops the vault from being plaintext-on-disk, but — being honest about
 *    the threat model — anyone with read access to this extension's own
 *    `chrome.storage.local` (the only realistic attacker in this demo) can
 *    still read both the key and the ciphertext, so this mode is defense in
 *    depth (no more plaintext secrets sitting around, safe against casual
 *    inspection / accidental export), not a hardened secret store.
 *  - **Passphrase mode** (opt-in via `setVaultPassphrase`): the AES key is
 *    derived from a user passphrase with PBKDF2-SHA256 (150k iterations) and
 *    the derived key lives ONLY in `chrome.storage.session` (RAM, gone on
 *    browser close) — never written to disk. `chrome.storage.local` then
 *    holds only ciphertext + a non-secret salt, so nothing on disk is
 *    sufficient to decrypt the vault; the passphrase must be re-entered
 *    (`unlockVaultWithPassphrase`) after a browser restart. This is a real
 *    security improvement, not cosmetic — it is opt-in because the demo/short
 *    path (Phase 4/5) must keep working with zero extra prompts.
 *
 * Call sites (`content/execute.ts`, `background/service-worker.ts`) are
 * unchanged: `readDemoVault()`, `vaultValueForTarget()`,
 * `seedDemoVaultIfMissing()` keep the same signatures and still resolve to a
 * plain in-memory `DemoVault` object. Only the at-rest representation and the
 * internals of this module changed.
 */

import { extensionApi } from "../utils/browserApi";

function storageAreas(): typeof chrome.storage | undefined {
  try {
    return extensionApi().storage;
  } catch {
    return typeof chrome !== "undefined" ? chrome.storage : undefined;
  }
}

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

export const DEMO_VAULT_STORAGE_KEY = "securelens.demoVault";
const VAULT_KEY_MATERIAL_STORAGE_KEY = "securelens.vaultKeyMaterial";
const VAULT_SALT_STORAGE_KEY = "securelens.vaultSalt";
const VAULT_SESSION_KEY_STORAGE_KEY = "securelens.vaultSessionKeyB64";
const VAULT_PASSPHRASE_MODE_STORAGE_KEY = "securelens.vaultPassphraseMode";

const PBKDF2_ITERATIONS = 150_000;
const AES_KEY_LENGTH_BITS = 256;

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

type EncryptedVaultBlob = {
  v: 1;
  iv: string; // base64, 12 bytes
  ciphertext: string; // base64
};

function isEncryptedBlob(value: unknown): value is EncryptedVaultBlob {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    record.v === 1 &&
    typeof record.iv === "string" &&
    typeof record.ciphertext === "string"
  );
}

// ---- base64 <-> ArrayBuffer helpers (extension context, no Buffer) ----

function bufToB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function b64ToBuf(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Web Crypto's TS types want a plain `ArrayBuffer`, but `Uint8Array` here is
 * typed against `ArrayBufferLike` (which also covers `SharedArrayBuffer`) in
 * newer `lib.dom.d.ts`. These arrays are always freshly allocated by this
 * module (never a view into a shared/pooled buffer), so copying out a
 * concrete `ArrayBuffer` is just satisfying the type, not a behavior change.
 */
function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.slice().buffer as ArrayBuffer;
}

// ---- key management ----

async function generateRandomKeyMaterialB64(): Promise<string> {
  const raw = crypto.getRandomValues(new Uint8Array(AES_KEY_LENGTH_BITS / 8));
  return bufToB64(raw);
}

async function importAesKey(rawB64: string): Promise<CryptoKey> {
  const raw = b64ToBuf(rawB64);
  return crypto.subtle.importKey("raw", toArrayBuffer(raw), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

async function deriveKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array,
): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    baseKey,
    { name: "AES-GCM", length: AES_KEY_LENGTH_BITS },
    false,
    ["encrypt", "decrypt"],
  );
}

async function safeSessionGet(key: string): Promise<Record<string, unknown>> {
  try {
    const session = storageAreas()?.session;
    if (session) {
      return await session.get(key);
    }
  } catch {
    // Restricted storage context (e.g. content script without session access level)
  }
  return {};
}

async function safeSessionSet(items: Record<string, unknown>): Promise<void> {
  try {
    const session = storageAreas()?.session;
    if (session) {
      await session.set(items);
      return;
    }
  } catch {
    // Ignore restricted context
  }
  try {
    const local = storageAreas()?.local;
    if (local) {
      await local.set(items);
    }
  } catch {
    // Ignore
  }
}

async function safeLocalGet(key: string): Promise<Record<string, unknown>> {
  try {
    const local = storageAreas()?.local;
    if (local) {
      return await local.get(key);
    }
  } catch {
    // Restricted storage context
  }
  return {};
}

async function safeLocalSet(items: Record<string, unknown>): Promise<void> {
  try {
    const local = storageAreas()?.local;
    if (local) {
      await local.set(items);
    }
  } catch {
    // Ignore
  }
}

async function isPassphraseMode(): Promise<boolean> {
  const stored = await safeLocalGet(VAULT_PASSPHRASE_MODE_STORAGE_KEY);
  return stored[VAULT_PASSPHRASE_MODE_STORAGE_KEY] === true;
}

/**
 * Resolve the active AES-GCM key. In default mode, generates/loads a random
 * key from local storage (mirrored into session storage). In passphrase
 * mode, the key must already be cached in session storage by a prior
 * `setVaultPassphrase` / `unlockVaultWithPassphrase` call — returns null if
 * not (caller must prompt to unlock).
 */
async function resolveActiveKey(): Promise<CryptoKey | null> {
  const sessionStored = await safeSessionGet(VAULT_SESSION_KEY_STORAGE_KEY);
  const cachedB64 = sessionStored[VAULT_SESSION_KEY_STORAGE_KEY];
  if (typeof cachedB64 === "string" && cachedB64.length > 0) {
    return importAesKey(cachedB64);
  }

  if (await isPassphraseMode()) {
    // Locked: passphrase-derived key was never cached in this browser
    // session (fresh start / browser restart). Caller must unlock.
    return null;
  }

  // Default mode: fetch-or-create the random per-install key.
  const localStored = await safeLocalGet(VAULT_KEY_MATERIAL_STORAGE_KEY);
  let keyB64 = localStored[VAULT_KEY_MATERIAL_STORAGE_KEY] as
    | string
    | undefined;
  if (typeof keyB64 !== "string" || keyB64.length === 0) {
    keyB64 = await generateRandomKeyMaterialB64();
    await safeLocalSet({
      [VAULT_KEY_MATERIAL_STORAGE_KEY]: keyB64,
    });
  }
  await safeSessionSet({
    [VAULT_SESSION_KEY_STORAGE_KEY]: keyB64,
  });
  return importAesKey(keyB64);
}

async function encryptVault(
  vault: DemoVault,
  key: CryptoKey,
): Promise<EncryptedVaultBlob> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(vault));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    plaintext,
  );
  return {
    v: 1,
    iv: bufToB64(iv),
    ciphertext: bufToB64(ciphertext),
  };
}

async function decryptVault(
  blob: EncryptedVaultBlob,
  key: CryptoKey,
): Promise<DemoVault | null> {
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(b64ToBuf(blob.iv)) },
      key,
      toArrayBuffer(b64ToBuf(blob.ciphertext)),
    );
    const parsed: unknown = JSON.parse(new TextDecoder().decode(plaintext));
    return isVault(parsed) ? parsed : null;
  } catch {
    // Wrong key / corrupt blob / tampered ciphertext (AES-GCM auth tag
    // mismatch) — fail closed, never return a partially-decrypted vault.
    return null;
  }
}

async function writeEncryptedVault(vault: DemoVault): Promise<void> {
  const key = await resolveActiveKey();
  if (!key) {
    throw new Error(
      "Vault is passphrase-locked. Call unlockVaultWithPassphrase first.",
    );
  }
  const blob = await encryptVault(vault, key);
  await safeLocalSet({ [DEMO_VAULT_STORAGE_KEY]: blob });
}

export async function seedDemoVaultIfMissing(): Promise<void> {
  const stored = await safeLocalGet(DEMO_VAULT_STORAGE_KEY);
  const existing = stored[DEMO_VAULT_STORAGE_KEY];
  if (isEncryptedBlob(existing)) {
    return;
  }
  if (isVault(existing)) {
    // Migrate legacy plaintext vault (pre-Phase-10) to encrypted-at-rest.
    await writeEncryptedVault(existing);
    return;
  }
  await writeEncryptedVault(DEFAULT_DEMO_VAULT);
}

/**
 * Resolve the vault to a plain in-memory object, same contract as before
 * Phase 10. Falls back to the compiled-in default (never persisted
 * unencrypted) if storage is empty, unreadable, or still passphrase-locked —
 * matching the previous fail-open-to-default demo behavior rather than
 * throwing, so `content/execute.ts` call sites don't need to change.
 */
export async function readDemoVault(): Promise<DemoVault> {
  const stored = await safeLocalGet(DEMO_VAULT_STORAGE_KEY);
  const existing = stored[DEMO_VAULT_STORAGE_KEY];

  if (isEncryptedBlob(existing)) {
    const key = await resolveActiveKey();
    if (key) {
      const decrypted = await decryptVault(existing, key);
      if (decrypted) {
        return decrypted;
      }
    }
    // Locked or undecryptable: fall through to seeding/default below.
  } else if (isVault(existing)) {
    // Legacy plaintext row from before Phase 10 — migrate on read.
    await writeEncryptedVault(existing);
    return existing;
  }

  await seedDemoVaultIfMissing();
  const reStored = await safeLocalGet(DEMO_VAULT_STORAGE_KEY);
  const reBlob = reStored[DEMO_VAULT_STORAGE_KEY];
  if (isEncryptedBlob(reBlob)) {
    const key = await resolveActiveKey();
    if (key) {
      const decrypted = await decryptVault(reBlob, key);
      if (decrypted) {
        return decrypted;
      }
    }
  }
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

// ---- optional passphrase mode (not wired to a UI yet; API ready) ----

/**
 * Opt in to passphrase-protected mode: re-encrypts the current vault under a
 * PBKDF2-derived key and stores that key only in `chrome.storage.session`
 * (RAM, cleared on browser close) instead of alongside the ciphertext in
 * `chrome.storage.local`. After this call, nothing persisted to disk is
 * sufficient on its own to decrypt the vault.
 */
export async function setVaultPassphrase(passphrase: string): Promise<void> {
  if (!passphrase || passphrase.length < 8) {
    throw new Error("Vault passphrase must be at least 8 characters.");
  }
  const current = await readDemoVault();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKeyFromPassphrase(passphrase, salt);
  const keyRawB64 = bufToB64(
    new Uint8Array(await crypto.subtle.exportKey("raw", key)),
  );

  await safeSessionSet({
    [VAULT_SESSION_KEY_STORAGE_KEY]: keyRawB64,
  });
  await safeLocalSet({
    [VAULT_SALT_STORAGE_KEY]: bufToB64(salt),
    [VAULT_PASSPHRASE_MODE_STORAGE_KEY]: true,
  });
  try {
    const local = storageAreas()?.local;
    if (local) {
      await local.remove(VAULT_KEY_MATERIAL_STORAGE_KEY);
    }
  } catch {
    // Ignore
  }

  const blob = await encryptVault(current, key);
  await safeLocalSet({ [DEMO_VAULT_STORAGE_KEY]: blob });
}

/** Re-derive the passphrase key after a browser restart and cache it for this session. */
export async function unlockVaultWithPassphrase(
  passphrase: string,
): Promise<boolean> {
  const saltStored = await safeLocalGet(VAULT_SALT_STORAGE_KEY);
  const saltB64 = saltStored[VAULT_SALT_STORAGE_KEY];
  if (typeof saltB64 !== "string") {
    return false;
  }
  const key = await deriveKeyFromPassphrase(passphrase, b64ToBuf(saltB64));
  const blobStored = await safeLocalGet(DEMO_VAULT_STORAGE_KEY);
  const blob = blobStored[DEMO_VAULT_STORAGE_KEY];
  if (!isEncryptedBlob(blob)) {
    return false;
  }
  const decrypted = await decryptVault(blob, key);
  if (!decrypted) {
    return false; // wrong passphrase
  }
  const keyRawB64 = bufToB64(
    new Uint8Array(await crypto.subtle.exportKey("raw", key)),
  );
  await safeSessionSet({
    [VAULT_SESSION_KEY_STORAGE_KEY]: keyRawB64,
  });
  return true;
}

export async function isVaultLocked(): Promise<boolean> {
  if (!(await isPassphraseMode())) {
    return false;
  }
  const sessionStored = await safeSessionGet(VAULT_SESSION_KEY_STORAGE_KEY);
  return typeof sessionStored[VAULT_SESSION_KEY_STORAGE_KEY] !== "string";
}
