import type { Env } from "../env";
import { decryptAesGcm, encryptAesGcm } from "../lib/crypto";
import {
  deleteSetting,
  getSetting,
  setEphemeralSetting,
  setSetting,
  consumeEphemeralSetting,
} from "../lib/settings";
import {
  hasPauthClientConfig,
  isPasskeyConfigured,
  isPasswordLoginEnabled,
  isPauthConfigured,
} from "../lib/system-state";

const SETTING_ISSUER = "pauth_issuer";
const SETTING_CLIENT_ID = "pauth_client_id";
const SETTING_CLIENT_SECRET = "pauth_client_secret";
const SETTING_REDIRECT_URI = "pauth_redirect_uri";
const SETTING_ENABLED = "pauth_enabled";
const SETTING_BOUND_SUB = "pauth_bound_sub";
const SETTING_BOUND_ADMIN_ID = "pauth_bound_admin_id";

export const PAUTH_ATTEMPT_COOKIE = "pauth_oidc_attempt";
const OIDC_STATE_PREFIX = "pauth_oidc_state:";
const OIDC_STATE_TTL_SECONDS = 600;

export type PauthConfigInput = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type PauthConfig = {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

type OidcAttemptPayload = {
  state: string;
  mode: "bind" | "login";
  adminId?: string;
};

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

export function pauthAuthorizeUrl(issuer: string): string {
  return `${normalizeIssuer(issuer)}/api/l2/authorize`;
}

export function pauthTokenUrl(issuer: string): string {
  return `${normalizeIssuer(issuer)}/api/l2/token`;
}

export function pauthUserinfoUrl(issuer: string): string {
  return `${normalizeIssuer(issuer)}/api/l2/userinfo`;
}

export function pauthAttemptCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "Lax" as const,
    path: "/",
    maxAge: OIDC_STATE_TTL_SECONDS,
  };
}

/** Decode JWT payload claims without signature verification (opaque trust after token exchange). */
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

export async function savePauthConfig(
  env: Env,
  input: PauthConfigInput
): Promise<void> {
  const issuer = normalizeIssuer(input.issuer.trim());
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret;
  const redirectUri = input.redirectUri.trim();
  if (!issuer || !clientId || !clientSecret || !redirectUri) {
    throw new Error("incomplete_pauth_config");
  }

  const secretEnc = await encryptAesGcm(env.TOKEN_ENC_KEY, clientSecret);
  await setSetting(env.DB, SETTING_ISSUER, issuer);
  await setSetting(env.DB, SETTING_CLIENT_ID, clientId);
  await setSetting(env.DB, SETTING_CLIENT_SECRET, secretEnc);
  await setSetting(env.DB, SETTING_REDIRECT_URI, redirectUri);
  // Do NOT set pauth_enabled here — only after a successful in-app bind.
}

/** Client credentials only (may exist before identity bind / enable). */
export async function loadPauthCredentials(
  env: Env
): Promise<PauthConfig | null> {
  const [issuer, clientId, secretEnc, redirectUri] = await Promise.all([
    getSetting(env.DB, SETTING_ISSUER),
    getSetting(env.DB, SETTING_CLIENT_ID),
    getSetting(env.DB, SETTING_CLIENT_SECRET),
    getSetting(env.DB, SETTING_REDIRECT_URI),
  ]);
  if (!issuer || !clientId || !secretEnc || !redirectUri) {
    return null;
  }
  const clientSecret = await decryptAesGcm(env.TOKEN_ENC_KEY, secretEnc);
  return { issuer, clientId, clientSecret, redirectUri };
}

/** Login-ready config: credentials + enabled flag. */
export async function loadPauthConfig(env: Env): Promise<PauthConfig | null> {
  if (!(await isPauthConfigured(env.DB))) {
    return null;
  }
  return loadPauthCredentials(env);
}

export async function clearPauthConfig(
  db: D1Database
): Promise<"ok" | "cannot_remove_last_login_method" | "not_configured"> {
  const clientConfigured = await hasPauthClientConfig(db);
  const enabled = await isPauthConfigured(db);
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

  await deleteSetting(db, SETTING_ENABLED);
  await deleteSetting(db, SETTING_BOUND_SUB);
  await deleteSetting(db, SETTING_BOUND_ADMIN_ID);
  await deleteSetting(db, SETTING_ISSUER);
  await deleteSetting(db, SETTING_CLIENT_ID);
  await deleteSetting(db, SETTING_CLIENT_SECRET);
  await deleteSetting(db, SETTING_REDIRECT_URI);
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

export async function beginPauthLogin(
  env: Env
): Promise<
  | { ok: true; url: string; attemptId: string }
  | { ok: false; error: string }
> {
  const config = await loadPauthConfig(env);
  if (!config) {
    return { ok: false, error: "pauth_not_configured" };
  }

  const oauthState = crypto.randomUUID();
  const attemptId = await storeOidcAttempt(env.DB, {
    state: oauthState,
    mode: "login",
  });

  const url = new URL(pauthAuthorizeUrl(config.issuer));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", oauthState);
  return { ok: true, url: url.toString(), attemptId };
}

export async function beginPauthBind(
  env: Env,
  adminId: string
): Promise<
  | { ok: true; url: string; attemptId: string }
  | { ok: false; error: string }
> {
  const config = await loadPauthCredentials(env);
  if (!config) {
    return { ok: false, error: "pauth_client_not_configured" };
  }

  const oauthState = crypto.randomUUID();
  const attemptId = await storeOidcAttempt(env.DB, {
    state: oauthState,
    mode: "bind",
    adminId,
  });

  const url = new URL(pauthAuthorizeUrl(config.issuer));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", oauthState);
  return { ok: true, url: url.toString(), attemptId };
}

async function resolveSubFromTokenResponse(
  config: PauthConfig,
  json: { access_token?: string; id_token?: string }
): Promise<string | null> {
  if (typeof json.id_token === "string" && json.id_token) {
    const claims = decodeJwtPayload(json.id_token);
    if (claims && typeof claims.sub === "string" && claims.sub) {
      return claims.sub;
    }
  }

  if (!json.access_token) return null;

  // Opaque access_token: try userinfo. Also try decoding if it happens to be a JWT.
  const asJwt = decodeJwtPayload(json.access_token);
  if (asJwt && typeof asJwt.sub === "string" && asJwt.sub) {
    return asJwt.sub;
  }

  try {
    const res = await fetch(pauthUserinfoUrl(config.issuer), {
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

export async function completePauthCallback(
  env: Env,
  code: string,
  state: string,
  attemptId: string
): Promise<
  | { ok: true; mode: "bind" | "login"; adminId: string }
  | { ok: false; error: string }
> {
  const attempt = await consumeOidcAttempt(env.DB, attemptId);
  if (!attempt || attempt.state !== state) {
    return { ok: false, error: "invalid_state" };
  }

  const config = await loadPauthCredentials(env);
  if (!config) {
    return { ok: false, error: "pauth_not_configured" };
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
    tokenRes = await fetch(pauthTokenUrl(config.issuer), {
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
    if (!attempt.adminId) {
      return { ok: false, error: "invalid_bind_attempt" };
    }
    await setSetting(env.DB, SETTING_BOUND_SUB, sub);
    await setSetting(env.DB, SETTING_BOUND_ADMIN_ID, attempt.adminId);
    await setSetting(env.DB, SETTING_ENABLED, "true");
    return { ok: true, mode: "bind", adminId: attempt.adminId };
  }

  // Login: sub must match the in-app binding (spec §4.4).
  const [boundSub, boundAdminId] = await Promise.all([
    getSetting(env.DB, SETTING_BOUND_SUB),
    getSetting(env.DB, SETTING_BOUND_ADMIN_ID),
  ]);
  if (!boundSub || !boundAdminId || boundSub !== sub) {
    return { ok: false, error: "sub_not_bound" };
  }
  if (!(await isPauthConfigured(env.DB))) {
    return { ok: false, error: "pauth_not_configured" };
  }

  return { ok: true, mode: "login", adminId: boundAdminId };
}
