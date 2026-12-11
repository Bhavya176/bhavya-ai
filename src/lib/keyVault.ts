// Zero-Trust Client-Side E2EE Key Vault using Web Crypto (PBKDF2-SHA256 + AES-256-GCM).
// Passphrases remain strictly in memory for the current session and are never stored
// in localStorage or uploaded to Supabase.

import { create } from "zustand";
import type { Provider } from "./models";

export const E2EE_VAULT_PREFIX = "bhavya-e2ee-v1:";
export const DEFAULT_PBKDF2_ITERATIONS = 210_000;
/** Upper bound on envelope-supplied iteration counts (prevents CPU-exhaustion payloads). */
export const MAX_PBKDF2_ITERATIONS = 5_000_000;
/** Minimum passphrase length when creating or re-keying a vault. */
export const MIN_VAULT_PASSPHRASE_LENGTH = 12;

interface E2EEEnvelope {
  v: 1;
  alg: "PBKDF2-SHA256+AES-256-GCM";
  iter: number;
  salt: string;
  iv: string;
  ct: string;
}

function getCrypto(): Crypto {
  if (typeof globalThis !== "undefined" && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error("Web Crypto API is unavailable in this environment.");
}

function toBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function fromBase64(b64: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number,
  usages: KeyUsage[],
): Promise<CryptoKey> {
  const crypto = getCrypto();
  const raw = new TextEncoder().encode(passphrase);
  const keyMaterial = await crypto.subtle.importKey("raw", toArrayBuffer(raw), "PBKDF2", false, [
    "deriveKey",
  ]);
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usages,
  );
}

export function isEncryptedKeyPayload(value?: string | null): boolean {
  return typeof value === "string" && value.startsWith(E2EE_VAULT_PREFIX);
}

export async function encryptApiKey(
  plaintext: string,
  passphrase: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<string> {
  if (!passphrase) {
    throw new Error("Vault passphrase cannot be empty.");
  }
  const crypto = getCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, iterations, ["encrypt"]);

  const encoded = new TextEncoder().encode(plaintext);
  const ciphertextBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(encoded),
  );

  const envelope: E2EEEnvelope = {
    v: 1,
    alg: "PBKDF2-SHA256+AES-256-GCM",
    iter: iterations,
    salt: toBase64(salt),
    iv: toBase64(iv),
    ct: toBase64(new Uint8Array(ciphertextBuf)),
  };

  return E2EE_VAULT_PREFIX + toBase64(new TextEncoder().encode(JSON.stringify(envelope)));
}

export async function decryptApiKey(payload: string, passphrase: string): Promise<string> {
  if (!isEncryptedKeyPayload(payload)) {
    return payload;
  }
  if (!passphrase) {
    throw new Error("Vault passphrase is required to decrypt API keys.");
  }

  let envelope: E2EEEnvelope;
  try {
    const jsonBytes = fromBase64(payload.slice(E2EE_VAULT_PREFIX.length));
    envelope = JSON.parse(new TextDecoder().decode(jsonBytes)) as E2EEEnvelope;
  } catch {
    throw new Error("Corrupted encrypted API key payload.");
  }

  if (
    envelope?.v !== 1 ||
    !envelope.salt ||
    !envelope.iv ||
    !envelope.ct ||
    typeof envelope.iter !== "number" ||
    !Number.isInteger(envelope.iter) ||
    envelope.iter < 10_000 ||
    envelope.iter > MAX_PBKDF2_ITERATIONS
  ) {
    throw new Error("Unsupported or invalid encrypted API key envelope.");
  }

  const crypto = getCrypto();
  const salt = fromBase64(envelope.salt);
  const iv = fromBase64(envelope.iv);
  const ct = fromBase64(envelope.ct);
  const key = await deriveAesKey(passphrase, salt, envelope.iter, ["decrypt"]);

  try {
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ct),
    );
    return new TextDecoder().decode(plainBuf);
  } catch {
    throw new Error("Invalid vault passphrase or tampered encrypted key payload.");
  }
}

export async function decryptCloudApiKeys(
  rawKeys: Partial<Record<Provider, string>>,
  passphrase: string | null,
): Promise<{
  plaintextKeys: Partial<Record<Provider, string>>;
  encryptedKeys: Partial<Record<Provider, string>>;
  lockedCount: number;
  wrongPassphrase: boolean;
}> {
  const plaintextKeys: Partial<Record<Provider, string>> = {};
  const encryptedKeys: Partial<Record<Provider, string>> = {};
  let lockedCount = 0;
  let wrongPassphrase = false;

  for (const [provider, rawVal] of Object.entries(rawKeys) as Array<
    [Provider, string | undefined]
  >) {
    if (!rawVal) continue;
    if (!isEncryptedKeyPayload(rawVal)) {
      plaintextKeys[provider] = rawVal;
      continue;
    }

    if (!passphrase) {
      encryptedKeys[provider] = rawVal;
      lockedCount++;
      continue;
    }

    try {
      plaintextKeys[provider] = await decryptApiKey(rawVal, passphrase);
    } catch {
      encryptedKeys[provider] = rawVal;
      lockedCount++;
      wrongPassphrase = true;
    }
  }

  return { plaintextKeys, encryptedKeys, lockedCount, wrongPassphrase };
}

interface KeyVaultSessionState {
  /** In-memory vault passphrase (never persisted to localStorage). */
  passphrase: string | null;
  /** Cloud-encrypted keys awaiting passphrase unlock in this session. */
  lockedCloudKeys: Partial<Record<Provider, string>>;
  setPassphrase: (passphrase: string | null) => void;
  setLockedCloudKeys: (keys: Partial<Record<Provider, string>>) => void;
  clearVault: () => void;
}

export const useKeyVaultStore = create<KeyVaultSessionState>((set) => ({
  passphrase: null,
  lockedCloudKeys: {},
  setPassphrase: (passphrase) => set({ passphrase }),
  setLockedCloudKeys: (lockedCloudKeys) => set({ lockedCloudKeys }),
  clearVault: () => set({ passphrase: null, lockedCloudKeys: {} }),
}));

/**
 * Encodes an API key for upload to the cloud `user_api_keys` table.
 *
 * Security: keys are only ever uploaded end-to-end encrypted. Without an
 * enabled + unlocked vault this returns `null` and the caller must not upload.
 */
export async function encodeApiKeyForCloud(
  rawKey: string,
  e2eeEnabled: boolean,
  passphrase: string | null | undefined,
): Promise<string | null> {
  if (!rawKey) return null;
  if (!e2eeEnabled || !passphrase) return null;
  return isEncryptedKeyPayload(rawKey) ? rawKey : encryptApiKey(rawKey, passphrase);
}
