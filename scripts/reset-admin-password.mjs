#!/usr/bin/env node
/**
 * Reset admin password via Wrangler D1 (remote or local).
 *
 * Usage:
 *   npm run reset-admin-password -- --password 'Admin-Pass1!'
 *   npm run reset-admin-password -- --password 'Admin-Pass1!' --username admin --remote
 *   npm run reset-admin-password -- --password 'Admin-Pass1!' --local
 *
 * Defaults: username=admin, config=wrangler.local.jsonc, --remote
 */

import { spawnSync } from "node:child_process";
import { webcrypto } from "node:crypto";

const crypto = webcrypto;

const MIN_PASSWORD_LENGTH = 8;

function validatePassword(password) {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_short" };
  }
  if (
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return { ok: false, error: "password_complexity" };
  }
  return { ok: true };
}

function bytesToBase64(bytes) {
  return Buffer.from(bytes).toString("base64");
}

async function hashPassword(password) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const pwBytes = new TextEncoder().encode(password);
  const key = await crypto.subtle.importKey(
    "raw",
    pwBytes,
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const derivedBits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations: 100_000,
      hash: "SHA-256",
    },
    key,
    256
  );
  return {
    hashB64: bytesToBase64(new Uint8Array(derivedBits)),
    saltB64: bytesToBase64(saltBytes),
  };
}

function sqlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function parseArgs(argv) {
  const out = {
    password: "",
    username: "admin",
    config: "wrangler.local.jsonc",
    remote: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--password") out.password = argv[++i] ?? "";
    else if (a === "--username") out.username = argv[++i] ?? "admin";
    else if (a === "--config") out.config = argv[++i] ?? out.config;
    else if (a === "--remote") out.remote = true;
    else if (a === "--local") out.remote = false;
    else if (a === "--help" || a === "-h") out.help = true;
  }
  return out;
}

function usage() {
  console.log(`Reset offlineweb admin password via wrangler d1 execute.

Options:
  --password <pwd>   New password (required). Must be 8+ with upper, lower, digit, special.
  --username <name>  Admin username (default: admin)
  --config <file>    Wrangler config (default: wrangler.local.jsonc)
  --remote           Target remote D1 (default)
  --local            Target local D1 instead
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    process.exit(0);
  }
  if (!args.password) {
    usage();
    console.error("Error: --password is required");
    process.exit(1);
  }

  const strength = validatePassword(args.password);
  if (!strength.ok) {
    console.error(
      strength.error === "password_too_short"
        ? "Error: password must be at least 8 characters"
        : "Error: password must include upper, lower, digit, and special character"
    );
    process.exit(1);
  }

  const { hashB64, saltB64 } = await hashPassword(args.password);
  const now = Math.floor(Date.now() / 1000);
  const sql = [
    `UPDATE admins SET password_hash = ${sqlQuote(hashB64)}, password_salt = ${sqlQuote(saltB64)}, updated_at = ${now} WHERE username = ${sqlQuote(args.username)};`,
    `DELETE FROM admin_sessions WHERE admin_id IN (SELECT id FROM admins WHERE username = ${sqlQuote(args.username)});`,
  ].join("\n");

  const wranglerArgs = [
    "wrangler",
    "d1",
    "execute",
    "DB",
    "--config",
    args.config,
    args.remote ? "--remote" : "--local",
    "--command",
    sql,
  ];

  console.log(
    `Updating password for username=${args.username} (${args.remote ? "remote" : "local"} D1)…`
  );
  const result = spawnSync("npx", wranglerArgs, {
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
  console.log("Done. Existing sessions for that admin were cleared.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
