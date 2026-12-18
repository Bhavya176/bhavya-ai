import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { saveGlobalKey } from "./config.js";
import { parseEnvFile } from "./envLayers.js";

const E2EE_VAULT_PREFIX = "bhavya-e2ee-v1:";
/** Same bounds as the web vault (src/lib/keyVault.ts): reject CPU-exhaustion payloads (L7). */
export const MIN_E2EE_PBKDF2_ITERATIONS = 10_000;
export const MAX_E2EE_PBKDF2_ITERATIONS = 5_000_000;

export function decryptE2EEKeyNode(payload: string, passphrase: string): string {
  if (!payload.startsWith(E2EE_VAULT_PREFIX)) return payload;
  const rawJson = Buffer.from(payload.slice(E2EE_VAULT_PREFIX.length), "base64").toString("utf8");
  const env = JSON.parse(rawJson) as {
    v?: number;
    iter?: number;
    salt?: string;
    iv?: string;
    ct?: string;
  };
  if (env.v !== 1 || !env.salt || !env.iv || !env.ct || typeof env.iter !== "number") {
    throw new Error("Unsupported E2EE key payload.");
  }
  if (
    !Number.isInteger(env.iter) ||
    env.iter < MIN_E2EE_PBKDF2_ITERATIONS ||
    env.iter > MAX_E2EE_PBKDF2_ITERATIONS
  ) {
    throw new Error("Unsupported E2EE key payload (iteration count out of range).");
  }
  const salt = Buffer.from(env.salt, "base64");
  const iv = Buffer.from(env.iv, "base64");
  const combined = Buffer.from(env.ct, "base64");
  if (salt.length < 16 || iv.length !== 12) {
    throw new Error("Unsupported E2EE key payload (invalid salt or IV length).");
  }
  if (combined.length <= 16) throw new Error("Corrupted E2EE ciphertext.");
  const tag = combined.subarray(combined.length - 16);
  const ct = combined.subarray(0, combined.length - 16);
  const key = crypto.pbkdf2Sync(passphrase, salt, env.iter, 32, "sha256");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

const AUTH_FILE = path.join(os.homedir(), ".bhavya-code.auth.json");

// No `targetDir` parameter on purpose: credentials are read from the process
// environment or the *package* .env only. Never let an untrusted workspace
// .env redirect authentication credentials to a rogue server.
export function getSupabaseCredentials(): { url: string; key: string } {
  const packageDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const packageEnv = parseEnvFile(path.join(packageDir, ".env"));

  // Trust environment variables or package configuration.
  // Never let an untrusted workspace .env redirect authentication credentials to a rogue server.
  const url =
    process.env.SUPABASE_URL ||
    packageEnv.SUPABASE_URL ||
    process.env.VITE_SUPABASE_URL ||
    packageEnv.VITE_SUPABASE_URL ||
    "https://jcktxyoqnnvghcplbxsl.supabase.co";

  const key =
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    packageEnv.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    packageEnv.VITE_SUPABASE_PUBLISHABLE_KEY ||
    "";

  return { url, key };
}

export async function loginWithSupabase(
  email: string,
  password: string,
  promptVaultPassphrase?: () => Promise<string | null>,
): Promise<{ success: boolean; message: string; userEmail?: string; syncedCount?: number }> {
  const { url, key } = getSupabaseCredentials();

  if (!url || !key) {
    return {
      success: false,
      message: "Supabase URL or Publishable Key not configured in project .env.",
    };
  }

  const supabase = createClient(url, key, {
    auth: { persistSession: false },
  });

  const { data, error } = await supabase.auth.signInWithPassword({
    email: email.trim(),
    password,
  });

  if (error || !data.user || !data.session) {
    return {
      success: false,
      message: error?.message || "Invalid email or password.",
    };
  }

  const userId = data.user.id;
  const userEmail = data.user.email || email;

  // Save auth token to ~/.bhavya-code.auth.json
  const authPayload = {
    userId,
    email: userEmail,
    accessToken: data.session.access_token,
    refreshToken: data.session.refresh_token,
    expiresAt: data.session.expires_at,
    loggedInAt: new Date().toISOString(),
  };

  const tmpAuthFile = `${AUTH_FILE}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmpAuthFile, JSON.stringify(authPayload, null, 2), {
    encoding: "utf8",
    mode: 0o600,
    flag: "wx",
  });
  try {
    fs.renameSync(tmpAuthFile, AUTH_FILE);
  } catch (err) {
    try {
      fs.unlinkSync(tmpAuthFile);
    } catch {
      /* ignore */
    }
    throw err;
  }
  try {
    fs.chmodSync(AUTH_FILE, 0o600);
  } catch {
    /* ignore on non-posix systems */
  }

  // Query synced API keys from user_api_keys table
  let syncedCount = 0;
  let decryptFailures = 0;
  let syncErrorMessage: string | null = null;
  const syncedProviders: string[] = [];

  try {
    const { data: userKeys, error: keysError } = await supabase
      .from("user_api_keys")
      .select("provider, api_key")
      .eq("user_id", userId);

    if (keysError) {
      syncErrorMessage = keysError.message || "Failed to query cloud API keys.";
    } else if (Array.isArray(userKeys)) {
      const hasEncrypted = userKeys.some(
        (item) => typeof item.api_key === "string" && item.api_key.startsWith(E2EE_VAULT_PREFIX),
      );
      let vaultPass: string | null = null;
      if (hasEncrypted && promptVaultPassphrase) {
        vaultPass = await promptVaultPassphrase();
      }

      for (const item of userKeys) {
        if (!item.api_key) continue;
        let resolvedKey = String(item.api_key);
        if (resolvedKey.startsWith(E2EE_VAULT_PREFIX)) {
          if (!vaultPass) {
            decryptFailures++;
            continue;
          }
          try {
            resolvedKey = decryptE2EEKeyNode(resolvedKey, vaultPass);
          } catch {
            decryptFailures++;
            continue;
          }
        }
        const provider = String(item.provider).toLowerCase();
        let envVar = "";
        if (provider === "groq") envVar = "GROQ_API_KEY";
        else if (provider === "gemini") envVar = "GEMINI_API_KEY";
        else if (provider === "nvidia") envVar = "NVIDIA_API_KEY";
        else if (provider === "openrouter") envVar = "OPENROUTER_API_KEY";
        else if (provider === "orcarouter") envVar = "ORCAROUTER_API_KEY";
        else if (provider === "mistral") envVar = "MISTRAL_API_KEY";

        if (envVar) {
          try {
            saveGlobalKey(envVar, resolvedKey);
            syncedCount++;
            syncedProviders.push(provider);
          } catch {
            // Malformed key (e.g. embedded newline) — skip it rather than corrupt the env file.
          }
        }
      }
    }
  } catch (err) {
    syncErrorMessage = (err as Error).message || "Cloud key sync failed.";
  }

  let message: string;
  if (syncedCount > 0 && decryptFailures === 0) {
    message = `Logged in as ${userEmail} and synced ${syncedCount} API key(s) (${syncedProviders.join(", ")})!`;
  } else if (syncedCount > 0 && decryptFailures > 0) {
    message = `Logged in as ${userEmail}. Synced ${syncedCount} key(s) (${syncedProviders.join(", ")}), but ${decryptFailures} E2EE key(s) could not be decrypted.`;
  } else if (decryptFailures > 0) {
    message = `Logged in as ${userEmail}, but ${decryptFailures} E2EE cloud key(s) were skipped (missing or incorrect Vault passphrase).`;
  } else if (syncErrorMessage) {
    message = `Logged in as ${userEmail}, but cloud key sync failed: ${syncErrorMessage}`;
  } else {
    message = `Logged in as ${userEmail}. No cloud API keys found in account; you can add one with /key.`;
  }

  return {
    success: true,
    userEmail,
    syncedCount,
    message,
  };
}

export function getLoggedInUser(): { email: string; userId: string; loggedInAt: string } | null {
  if (!fs.existsSync(AUTH_FILE)) return null;
  try {
    const raw = fs.readFileSync(AUTH_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed.email && parsed.userId) {
      return {
        email: parsed.email,
        userId: parsed.userId,
        loggedInAt: parsed.loggedInAt,
      };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function logoutUser(): boolean {
  if (fs.existsSync(AUTH_FILE)) {
    try {
      fs.unlinkSync(AUTH_FILE);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}
