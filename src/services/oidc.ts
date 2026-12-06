import type { Env } from "../env";
import { decryptAesGcm, encryptAesGcm } from "../lib/crypto";
import {
  consumeEphemeralSetting,
  deleteSetting,
  getSetting,
  setEphemeralSetting,
  setSetting,
} from "../lib/settings";
import {
  hasOidcClientConfig,
  isOidcConfigured,
  isPasskeyConfigured,
  isPasswordLoginEnabled,
} from "../lib/system-state";

/** Current settings keys (OIDC). Legacy `pauth_*` keys are read once for migration. */
const SETTING_ISSUER = "oidc_issuer";
const SETTING_CLIENT_ID = "oidc_client_id";
const SETTING_CLIENT_SECRET = "oidc_client_secret";
const SETTING_REDIRECT_URI = "oidc_redirect_uri";
const SETTING_ENABLED = "oidc_enabled";
const SETTING_BOUND_SUB = "oidc_bound_sub";
const SETTING_BOUND_ADMIN_ID = "oidc_bound_admin_id";

const LEGACY_PREFIX = "pauth_";

export const OIDC_ATTEMPT_COOKIE = "oidc_attempt";
const OIDC_STATE_PREFIX = "oidc_state:";
const OIDC_STATE_TTL_SECONDS = 600;

export type OidcConfigInput = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type OidcConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type OidcEndpoints = {
  authorization_endpoint: string;
  token_endpoint: string;
  userinfo_endpoint?: string;
};

type OidcAttemptPayload = {
  state: string;
  mode: "bind" | "login";
  adminId?: string;
  userId?: string;
};

const discoveryCache = new Map<string, OidcEndpoints>();

/** Test helper: clear in-memory Discovery cache. */
export function clearOidcDiscoveryCache(): void {
  discoveryCache.clear();
}

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

async function getSettingMigrated(
  db: D1Database,
  key: string
): Promise<string | null> {
  const current = await getSetting(db, key);
  if (current !== null) return current;
  if (!key.startsWith("oidc_")) return null;
  const legacy = await getSetting(db, LEGACY_PREFIX + key.slice("oidc_".length));
  return legacy;
}

export function oidcAttemptCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "Lax" as const,
    path: "/",
    maxAge: OIDC_STATE_TTL_SECONDS,
  };
}

/** Decode JWT payload claims without signature verification (trust after token exchange). */
export function decodeJwtPayload(
  jwt: string
): Record<string, unknown> | null {
  const parts = jwt.split(".");
  if (parts.length < 2) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const pad = "=".repeat((4 - (b64.length % 4)) % 4);
    const json = atob(b64 + pad);
    return JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Standard OIDC Discovery (RFC 8414 / OpenID Connect Discovery 1.0).
 * GET {issuer}/.well-known/openid-configuration
 */
export async function discoverOidcEndpoints(
  issuer: string
): Promise<OidcEndpoints> {
  const normalized = normalizeIssuer(issuer);
  const cached = discoveryCache.get(normalized);
  if (cached) return cached;

  const discoveryUrl = `${normalized}/.well-known/openid-configuration`;
  let res: Response;
  try {
    res = await fetch(discoveryUrl, {
      headers: { Accept: "application/json" },
    });
  } catch {
    throw new Error("discovery_failed");
  }
  if (!res.ok) {
    throw new Error("discovery_failed");
  }

  let doc: Record<string, unknown>;
  try {
    doc = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new Error("discovery_invalid");
  }

  const authorization_endpoint =
    typeof doc.authorization_endpoint === "string"
      ? doc.authorization_endpoint
      : "";
  const token_endpoint =
    typeof doc.token_endpoint === "string" ? doc.token_endpoint : "";
  if (!authorization_endpoint || !token_endpoint) {
    throw new Error("discovery_invalid");
  }

  const endpoints: OidcEndpoints = {
    authorization_endpoint,
    token_endpoint,
    userinfo_endpoint:
      typeof doc.userinfo_endpoint === "string"
        ? doc.userinfo_endpoint
        : undefined,
  };
  discoveryCache.set(normalized, endpoints);
  return endpoints;
}

/**
 * Admin settings form payload. Returns decrypted clientSecret so the UI can
 * mask/reveal like a normal secret field (admin session required at the route).
 */
export async function getOidcAdminConfig(env: Env): Promise<{
  configured: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  hasClientSecret: boolean;
}> {
  const [issuer, clientId, secretEnc, redirectUri] = await Promise.all([
    getSettingMigrated(env.DB, SETTING_ISSUER),
    getSettingMigrated(env.DB, SETTING_CLIENT_ID),
    getSettingMigrated(env.DB, SETTING_CLIENT_SECRET),
    getSettingMigrated(env.DB, SETTING_REDIRECT_URI),
  ]);
  let clientSecret = "";
  if (secretEnc) {
    try {
      clientSecret = await decryptAesGcm(env.TOKEN_ENC_KEY, secretEnc);
    } catch {
      clientSecret = "";
    }
  }
  return {
    configured: !!(issuer && clientId && secretEnc && redirectUri),
    issuer: issuer ?? "",
    clientId: clientId ?? "",
    clientSecret,
    redirectUri: redirectUri ?? "",
    hasClientSecret: !!clientSecret,
  };
}

export async function saveOidcConfig(
  env: Env,
  input: OidcConfigInput
): Promise<void> {
  const issuer = normalizeIssuer(input.issuer.trim());
  const clientId = input.clientId.trim();
  const redirectUri = input.redirectUri.trim();
  const incomingSecret = input.clientSecret;
  if (!issuer || !clientId || !redirectUri) {
    throw new Error("incomplete_oidc_config");
  }

  const existingSecretEnc = await getSettingMigrated(
    env.DB,
    SETTING_CLIENT_SECRET
  );
  const clientSecret = incomingSecret.trim()
    ? incomingSecret
    : existingSecretEnc
      ? await decryptAesGcm(env.TOKEN_ENC_KEY, existingSecretEnc)
      : "";
  if (!clientSecret) {
    throw new Error("incomplete_oidc_config");
  }

  // Validate standard discovery before persisting.
  await discoverOidcEndpoints(issuer);

  const secretEnc = incomingSecret.trim()
    ? await encryptAesGcm(env.TOKEN_ENC_KEY, clientSecret)
    : existingSecretEnc!;
  await setSetting(env.DB, SETTING_ISSUER, issuer);
  await setSetting(env.DB, SETTING_CLIENT_ID, clientId);
  await setSetting(env.DB, SETTING_CLIENT_SECRET, secretEnc);
  await setSetting(env.DB, SETTING_REDIRECT_URI, redirectUri);

  // Drop legacy keys if present.
  for (const suffix of [
    "issuer",
    "client_id",
    "client_secret",
    "redirect_uri",
  ]) {
    await deleteSetting(env.DB, LEGACY_PREFIX + suffix);
  }
  // Do NOT set oidc_enabled here — only after a successful in-app bind.
}

/** Client credentials only (may exist before identity bind / enable). */
export async function loadOidcCredentials(
  env: Env
): Promise<OidcConfig | null> {
  const [issuer, clientId, secretEnc, redirectUri] = await Promise.all([
    getSettingMigrated(env.DB, SETTING_ISSUER),
    getSettingMigrated(env.DB, SETTING_CLIENT_ID),
    getSettingMigrated(env.DB, SETTING_CLIENT_SECRET),
    getSettingMigrated(env.DB, SETTING_REDIRECT_URI),
  ]);
  if (!issuer || !clientId || !secretEnc || !redirectUri) {
    return null;
  }
  const clientSecret = await decryptAesGcm(env.TOKEN_ENC_KEY, secretEnc);
  return { issuer, clientId, clientSecret, redirectUri };
}

/** Login-ready config: credentials + enabled bind. */
export async function loadOidcConfig(env: Env): Promise<OidcConfig | null> {
  if (!(await isOidcConfigured(env.DB))) {
    return null;
  }
  return loadOidcCredentials(env);
}

export async function clearOidcConfig(
  db: D1Database
): Promise<"ok" | "cannot_remove_last_login_method" | "not_configured"> {
  const clientConfigured = await hasOidcClientConfig(db);
  const enabled = await isOidcConfigured(db);
  if (!clientConfigured && !enabled) {
    return "not_configured";
  }

  if (enabled) {
    const [passwordEnabled, passkeyConfigured] = await Promise.all([
      isPasswordLoginEnabled(db),
      isPasskeyConfigured(db),
    ]);
    if (!passwordEnabled && !passkeyConfigured) {
      return "cannot_remove_last_login_method";
    }
  }

  for (const key of [
    SETTING_ENABLED,
    SETTING_BOUND_SUB,
    SETTING_BOUND_ADMIN_ID,
    SETTING_ISSUER,
    SETTING_CLIENT_ID,
    SETTING_CLIENT_SECRET,
    SETTING_REDIRECT_URI,
  ]) {
    await deleteSetting(db, key);
    await deleteSetting(db, LEGACY_PREFIX + key.slice("oidc_".length));
  }
  return "ok";
}

/** Clear admin IdP binding only; keep global client credentials. */
export async function unbindAdminOidc(
  db: D1Database
): Promise<"ok" | "cannot_remove_last_login_method" | "not_bound"> {
  if (!(await isOidcConfigured(db))) {
    return "not_bound";
  }
  const [passwordEnabled, passkeyConfigured] = await Promise.all([
    isPasswordLoginEnabled(db),
    isPasskeyConfigured(db),
  ]);
  if (!passwordEnabled && !passkeyConfigured) {
    return "cannot_remove_last_login_method";
  }
  for (const key of [SETTING_ENABLED, SETTING_BOUND_SUB, SETTING_BOUND_ADMIN_ID]) {
    await deleteSetting(db, key);
    await deleteSetting(db, LEGACY_PREFIX + key.slice("oidc_".length));
  }
  return "ok";
}

/** Clear a web user's IdP binding (oidc_sub). */
export async function unbindUserOidc(
  db: D1Database,
  userId: string
): Promise<"ok" | "cannot_remove_last_login_method" | "not_bound" | "not_found"> {
  const row = await db
    .prepare(
      `SELECT oidc_sub, password_login_enabled, password_hash FROM api_users WHERE id = ?1`
    )
    .bind(userId)
    .first<{
      oidc_sub: string | null;
      password_login_enabled: number | null;
      password_hash: string | null;
    }>();
  if (!row) return "not_found";
  if (!row.oidc_sub) return "not_bound";

  const passwordOn =
    (row.password_login_enabled ?? 1) === 1 && Boolean(row.password_hash);
  const pk = await db
    .prepare(`SELECT COUNT(*) AS n FROM user_passkeys WHERE user_id = ?1`)
    .bind(userId)
    .first<{ n: number }>();
  const hasPasskey = (pk?.n ?? 0) > 0;
  if (!passwordOn && !hasPasskey) {
    return "cannot_remove_last_login_method";
  }

  await db
    .prepare(
      `UPDATE api_users SET oidc_sub = NULL, updated_at = ?1 WHERE id = ?2`
    )
    .bind(Math.floor(Date.now() / 1000), userId)
    .run();
  return "ok";
}

async function storeOidcAttempt(
  db: D1Database,
  payload: OidcAttemptPayload
): Promise<string> {
  const attemptId = crypto.randomUUID();
  await setEphemeralSetting(
    db,
    `${OIDC_STATE_PREFIX}${attemptId}`,
    JSON.stringify(payload),
    OIDC_STATE_TTL_SECONDS
  );
  return attemptId;
}

async function consumeOidcAttempt(
  db: D1Database,
  attemptId: string
): Promise<OidcAttemptPayload | null> {
  if (!attemptId) return null;
  const raw = await consumeEphemeralSetting(
    db,
    `${OIDC_STATE_PREFIX}${attemptId}`
  );
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as OidcAttemptPayload;
    if (
      typeof parsed.state !== "string" ||
      (parsed.mode !== "bind" && parsed.mode !== "login")
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function buildAuthorizeRedirect(
  config: OidcConfig,
  oauthState: string
): Promise<string> {
  const endpoints = await discoverOidcEndpoints(config.issuer);
  const url = new URL(endpoints.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", oauthState);
  return url.toString();
}

export async function beginOidcLogin(
  env: Env
): Promise<
  | { ok: true; url: string; attemptId: string }
  | { ok: false; error: string }
> {
  const config = await loadOidcConfig(env);
  if (!config) {
    return { ok: false, error: "oidc_not_configured" };
  }

  const oauthState = crypto.randomUUID();
  const attemptId = await storeOidcAttempt(env.DB, {
    state: oauthState,
    mode: "login",
  });

  try {
    const url = await buildAuthorizeRedirect(config, oauthState);
    return { ok: true, url, attemptId };
  } catch {
    return { ok: false, error: "discovery_failed" };
  }
}

export async function beginOidcBind(
  env: Env,
  account: { adminId: string } | { userId: string }
): Promise<
  | { ok: true; url: string; attemptId: string }
  | { ok: false; error: string }
> {
  const config = await loadOidcCredentials(env);
  if (!config) {
    return { ok: false, error: "oidc_client_not_configured" };
  }

  const oauthState = crypto.randomUUID();
  const attemptId = await storeOidcAttempt(env.DB, {
    state: oauthState,
    mode: "bind",
    ...("adminId" in account
      ? { adminId: account.adminId }
      : { userId: account.userId }),
  });

  try {
    const url = await buildAuthorizeRedirect(config, oauthState);
    return { ok: true, url, attemptId };
  } catch {
    return { ok: false, error: "discovery_failed" };
  }
}

async function resolveSubFromTokenResponse(
  config: OidcConfig,
  json: { access_token?: string; id_token?: string }
): Promise<string | null> {
  if (typeof json.id_token === "string" && json.id_token) {
    const claims = decodeJwtPayload(json.id_token);
    if (claims && typeof claims.sub === "string" && claims.sub) {
      return claims.sub;
    }
  }

  if (!json.access_token) return null;

  const asJwt = decodeJwtPayload(json.access_token);
  if (asJwt && typeof asJwt.sub === "string" && asJwt.sub) {
    return asJwt.sub;
  }

  try {
    const endpoints = await discoverOidcEndpoints(config.issuer);
    if (!endpoints.userinfo_endpoint) return null;
    const res = await fetch(endpoints.userinfo_endpoint, {
      headers: { Authorization: `Bearer ${json.access_token}` },
    });
    if (!res.ok) return null;
    const info = (await res.json()) as { sub?: string };
    if (typeof info.sub === "string" && info.sub) return info.sub;
  } catch {
    return null;
  }
  return null;
}

export type OidcComplete =
  | { ok: true; mode: "bind" | "login"; role: "admin"; adminId: string }
  | { ok: true; mode: "bind" | "login"; role: "user"; userId: string }
  | { ok: false; error: string };

export async function completeOidcCallback(
  env: Env,
  code: string,
  state: string,
  attemptId: string
): Promise<OidcComplete> {
  const attempt = await consumeOidcAttempt(env.DB, attemptId);
  if (!attempt || attempt.state !== state) {
    return { ok: false, error: "invalid_state" };
  }

  const config = await loadOidcCredentials(env);
  if (!config) {
    return { ok: false, error: "oidc_not_configured" };
  }

  let endpoints: OidcEndpoints;
  try {
    endpoints = await discoverOidcEndpoints(config.issuer);
  } catch {
    return { ok: false, error: "discovery_failed" };
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  let tokenRes: Response;
  try {
    tokenRes = await fetch(endpoints.token_endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch {
    return { ok: false, error: "token_request_failed" };
  }

  if (!tokenRes.ok) {
    return { ok: false, error: "token_exchange_failed" };
  }

  let json: { access_token?: string; id_token?: string };
  try {
    json = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
    };
  } catch {
    return { ok: false, error: "token_exchange_failed" };
  }

  if (!json.access_token && !json.id_token) {
    return { ok: false, error: "token_exchange_failed" };
  }

  const sub = await resolveSubFromTokenResponse(config, json);
  if (!sub) {
    return { ok: false, error: "sub_missing" };
  }

  if (attempt.mode === "bind") {
    if (attempt.adminId) {
      await setSetting(env.DB, SETTING_BOUND_SUB, sub);
      await setSetting(env.DB, SETTING_BOUND_ADMIN_ID, attempt.adminId);
      await setSetting(env.DB, SETTING_ENABLED, "true");
      await deleteSetting(env.DB, "pauth_enabled");
      await deleteSetting(env.DB, "pauth_bound_sub");
      await deleteSetting(env.DB, "pauth_bound_admin_id");
      return { ok: true, mode: "bind", role: "admin", adminId: attempt.adminId };
    }
    if (attempt.userId) {
      if (!(await isOidcConfigured(env.DB))) {
        return { ok: false, error: "oidc_not_configured" };
      }
      await env.DB.prepare(
        `UPDATE api_users SET oidc_sub = ?1, updated_at = ?2 WHERE id = ?3`
      )
        .bind(sub, Math.floor(Date.now() / 1000), attempt.userId)
        .run();
      return { ok: true, mode: "bind", role: "user", userId: attempt.userId };
    }
    return { ok: false, error: "invalid_bind_attempt" };
  }

  if (!(await hasOidcClientConfig(env.DB))) {
    return { ok: false, error: "oidc_not_configured" };
  }

  const [boundSub, boundAdminId] = await Promise.all([
    getSettingMigrated(env.DB, SETTING_BOUND_SUB),
    getSettingMigrated(env.DB, SETTING_BOUND_ADMIN_ID),
  ]);
  if (
    boundSub &&
    boundAdminId &&
    boundSub === sub &&
    (await isOidcConfigured(env.DB))
  ) {
    return { ok: true, mode: "login", role: "admin", adminId: boundAdminId };
  }

  const user = await env.DB.prepare(
    `SELECT id FROM api_users
     WHERE oidc_sub = ?1 AND enabled = 1 AND web_login_enabled = 1`
  )
    .bind(sub)
    .first<{ id: string }>();
  if (user && (await isOidcConfigured(env.DB))) {
    return { ok: true, mode: "login", role: "user", userId: user.id };
  }

  return { ok: false, error: "sub_not_bound" };
}
