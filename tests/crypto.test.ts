import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import {
  hashPassword,
  verifyPassword,
  encryptAesGcm,
  decryptAesGcm,
  sha256Hex,
} from "../src/lib/crypto";
import { getSetting, setSetting, deleteSetting } from "../src/lib/settings";

declare module "cloudflare:test" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}

describe("crypto helpers", () => {
  describe("password hashing (PBKDF2)", () => {
    it("successfully verifies correct password", async () => {
      const password = "my-secure-password-123";
      const { hashB64, saltB64 } = await hashPassword(password);
      expect(hashB64).toBeDefined();
      expect(saltB64).toBeDefined();

      const isValid = await verifyPassword(password, hashB64, saltB64);
      expect(isValid).toBe(true);
    });

    it("rejects incorrect password", async () => {
      const password = "correct-password";
      const { hashB64, saltB64 } = await hashPassword(password);

      const isValid = await verifyPassword("wrong-password", hashB64, saltB64);
      expect(isValid).toBe(false);
    });

    it("produces different hashes for the same password with random salts", async () => {
      const password = "same-password";
      const res1 = await hashPassword(password);
      const res2 = await hashPassword(password);

      expect(res1.saltB64).not.toBe(res2.saltB64);
      expect(res1.hashB64).not.toBe(res2.hashB64);
    });

    it("produces identical hash when providing the same custom salt", async () => {
      const password = "deterministic-password";
      const salt = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);

      const res1 = await hashPassword(password, salt);
      const res2 = await hashPassword(password, salt);

      expect(res1.saltB64).toBe(res2.saltB64);
      expect(res1.hashB64).toBe(res2.hashB64);
    });
  });

  describe("AES-GCM encryption and decryption", () => {
    const key = "example-token-encryption-key-32b";

    it("round-trips plaintext correctly", async () => {
      const plaintext = "UID=12345; CID=abcdef; SEID=xyz";
      const ciphertext = await encryptAesGcm(key, plaintext);
      expect(typeof ciphertext).toBe("string");
      expect(ciphertext).not.toBe(plaintext);

      const decrypted = await decryptAesGcm(key, ciphertext);
      expect(decrypted).toBe(plaintext);
    });

    it("produces different ciphertext for the same plaintext across runs (random IV)", async () => {
      const plaintext = "constant-secret-value";
      const c1 = await encryptAesGcm(key, plaintext);
      const c2 = await encryptAesGcm(key, plaintext);

      expect(c1).not.toBe(c2);

      expect(await decryptAesGcm(key, c1)).toBe(plaintext);
      expect(await decryptAesGcm(key, c2)).toBe(plaintext);
    });

    it("fails decryption with wrong key", async () => {
      const plaintext = "secret-data";
      const ciphertext = await encryptAesGcm(key, plaintext);

      await expect(
        decryptAesGcm("different-wrong-key-32bytes-long!", ciphertext)
      ).rejects.toThrow();
    });

    it("fails decryption with corrupted payload", async () => {
      await expect(decryptAesGcm(key, "invalid-base64-or-tampered")).rejects.toThrow();
    });
  });

  describe("sha256Hex", () => {
    it("computes standard SHA-256 hex digest", async () => {
      expect(await sha256Hex("")).toBe(
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
      );

      expect(await sha256Hex("hello")).toBe(
        "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824"
      );
    });
  });

  describe("settings helper with D1", () => {
    beforeAll(async () => {
      await env.DB.prepare(
        "CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT (unixepoch()))"
      ).run();
    });

    it("returns null for non-existent setting", async () => {
      const val = await getSetting(env.DB, "non_existent_key");
      expect(val).toBeNull();
    });

    it("sets and gets a setting value", async () => {
      await setSetting(env.DB, "test_key", "test_value");
      const val = await getSetting(env.DB, "test_key");
      expect(val).toBe("test_value");
    });

    it("overwrites existing setting on setSetting (upsert)", async () => {
      await setSetting(env.DB, "update_key", "initial");
      expect(await getSetting(env.DB, "update_key")).toBe("initial");

      await setSetting(env.DB, "update_key", "updated");
      expect(await getSetting(env.DB, "update_key")).toBe("updated");
    });

    it("deletes a setting", async () => {
      await setSetting(env.DB, "delete_key", "temp_value");
      expect(await getSetting(env.DB, "delete_key")).toBe("temp_value");

      await deleteSetting(env.DB, "delete_key");
      expect(await getSetting(env.DB, "delete_key")).toBeNull();
    });
  });
});
