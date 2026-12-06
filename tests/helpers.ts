import type { Env } from "../src/env";
import { env } from "cloudflare:test";

/** Apply D1 schema needed by auth / settings tests. */
export async function ensureSchema(db: D1Database): Promise<void> {
  await db.batch([
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        token_hash TEXT,
        token_enc TEXT,
        path_id TEXT NOT NULL DEFAULT '',
        path_alias TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_admins_token_hash ON admins(token_hash)`
    ),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_passkeys (
        id TEXT PRIMARY KEY,
        admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT '',
        credential_id TEXT NOT NULL UNIQUE,
        public_key TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports TEXT,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS admin_sessions (
        id TEXT PRIMARY KEY,
        admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS api_users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path_id TEXT NOT NULL,
        path_alias TEXT NOT NULL DEFAULT '',
        enabled INTEGER NOT NULL DEFAULT 1,
        token_hash TEXT,
        token_enc TEXT,
        password_hash TEXT,
        password_salt TEXT,
        web_login_enabled INTEGER NOT NULL DEFAULT 0,
        password_login_enabled INTEGER NOT NULL DEFAULT 1,
        oidc_sub TEXT,
        created_at INTEGER NOT NULL DEFAULT (unixepoch()),
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(
      `CREATE INDEX IF NOT EXISTS idx_api_users_token_hash ON api_users(token_hash)`
    ),
    db.prepare(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_api_users_oidc_sub ON api_users(oidc_sub)`
    ),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES api_users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS user_passkeys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES api_users(id) ON DELETE CASCADE,
        name TEXT NOT NULL DEFAULT '',
        credential_id TEXT NOT NULL UNIQUE,
        public_key TEXT NOT NULL,
        counter INTEGER NOT NULL DEFAULT 0,
        transports TEXT,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      )
    `),
    db.prepare(`
      CREATE TABLE IF NOT EXISTS login_rate_limits (
        bucket_key TEXT PRIMARY KEY,
        window_start INTEGER NOT NULL,
        count INTEGER NOT NULL
      )
    `),
  ]);
  await clearLoginRateLimits(db);
}

/** Reset app-level login rate-limit buckets (tests share one D1). */
export async function clearLoginRateLimits(db: D1Database): Promise<void> {
  await db.prepare("DELETE FROM login_rate_limits").run();
}

/** Env with test secrets when wrangler has none loaded. */
export function testEnv(): Env {
  return {
    ...env,
    SESSION_SECRET:
      env.SESSION_SECRET || "example-session-secret-at-least-32-chars-long",
    TOKEN_ENC_KEY: env.TOKEN_ENC_KEY || "example-token-encryption-key-32b",
    ORIGIN: env.ORIGIN || "https://offline.example.com",
  };
}

export function parseSetCookie(header: string | null): string | null {
  if (!header) return null;
  const first = header.split(";")[0];
  const eq = first.indexOf("=");
  if (eq < 0) return null;
  return first.slice(eq + 1);
}

/** Read a named cookie from a Response (supports multiple Set-Cookie). */
export function getCookieFromResponse(
  res: Response,
  name: string
): string | null {
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const list =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : [];
  if (list.length === 0) {
    const single = res.headers.get("Set-Cookie");
    if (single) list.push(single);
  }
  for (const raw of list) {
    const first = raw.split(";")[0];
    const eq = first.indexOf("=");
    if (eq < 0) continue;
    if (first.slice(0, eq) !== name) continue;
    const value = first.slice(eq + 1);
    // Skip cleared cookies (logout / role switch).
    if (!value) continue;
    return value;
  }
  return null;
}

export function fakeIdToken(sub: string): string {
  const b64url = (obj: object) =>
    btoa(JSON.stringify(obj))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
  return `${b64url({ alg: "none", typ: "JWT" })}.${b64url({ sub })}.sig`;
}
