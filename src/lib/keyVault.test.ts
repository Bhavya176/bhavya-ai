import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import {
  E2EE_VAULT_PREFIX,
  decryptApiKey,
  decryptCloudApiKeys,
  encryptApiKey,
  isEncryptedKeyPayload,
} from "./keyVault";

describe("keyVault (Zero-Trust E2EE PBKDF2 + AES-GCM)", () => {
  it("encrypts and decrypts API keys cleanly with random salt/IV per payload", async () => {
    const secret = "AIzaSy-test-secret-key-123456";
    const passphrase = "correct-horse-battery-staple";

    const enc1 = await encryptApiKey(secret, passphrase, 20_000);
    const enc2 = await encryptApiKey(secret, passphrase, 20_000);

    expect(isEncryptedKeyPayload(enc1)).toBe(true);
    expect(enc1.startsWith(E2EE_VAULT_PREFIX)).toBe(true);
    expect(enc1).not.toContain(secret);
    expect(enc1).not.toBe(enc2);

    const dec1 = await decryptApiKey(enc1, passphrase);
    const dec2 = await decryptApiKey(enc2, passphrase);
    expect(dec1).toBe(secret);
    expect(dec2).toBe(secret);
  });

  it("rejects wrong passphrase and tampered ciphertext", async () => {
    const enc = await encryptApiKey("gsk_secret_token", "my-passphrase", 20_000);
    await expect(decryptApiKey(enc, "wrong-passphrase")).rejects.toThrow(
      /Invalid vault passphrase/,
    );

    // Flip character inside base64 payload
    const corrupted = enc.slice(0, -4) + "AAAA";
    await expect(decryptApiKey(corrupted, "my-passphrase")).rejects.toThrow();
  });

  it("supports mixed plaintext + encrypted keys in decryptCloudApiKeys", async () => {
    const pass = "vault-pass-99";
    const encGroq = await encryptApiKey("gsk_real_key", pass, 20_000);
    const raw = {
      gemini: "AIza-legacy-plaintext",
      groq: encGroq,
    };

    const locked = await decryptCloudApiKeys(raw, null);
    expect(locked.plaintextKeys.gemini).toBe("AIza-legacy-plaintext");
    expect(locked.plaintextKeys.groq).toBeUndefined();
    expect(locked.lockedCount).toBe(1);
    expect(locked.encryptedKeys.groq).toBe(encGroq);

    const unlocked = await decryptCloudApiKeys(raw, pass);
    expect(unlocked.lockedCount).toBe(0);
    expect(unlocked.wrongPassphrase).toBe(false);
    expect(unlocked.plaintextKeys.groq).toBe("gsk_real_key");
  });

  it("interoperates seamlessly with Node crypto AES-GCM decryption for CLI /login", async () => {
    const pass = "cli-web-interop-pass";
    const enc = await encryptApiKey("sk-or-v1-interop-key", pass, 20_000);
    const jsonStr = Buffer.from(enc.slice(E2EE_VAULT_PREFIX.length), "base64").toString("utf8");
    const env = JSON.parse(jsonStr) as {
      iter: number;
      salt: string;
      iv: string;
      ct: string;
    };

    const salt = Buffer.from(env.salt, "base64");
    const iv = Buffer.from(env.iv, "base64");
    const combined = Buffer.from(env.ct, "base64");
    const tag = combined.subarray(combined.length - 16);
    const ct = combined.subarray(0, combined.length - 16);

    const key = crypto.pbkdf2Sync(pass, salt, env.iter, 32, "sha256");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
    expect(decrypted).toBe("sk-or-v1-interop-key");
  });
});
