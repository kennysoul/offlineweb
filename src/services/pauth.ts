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
  isPasskeyConfigured,
  isPasswordLoginEnabled,
  isPauthConfigured,
} from "../lib/system-state";

const SETTING_ISSUER = "pauth_issuer";
const SETTING_CLIENT_ID = "pauth_client_id";
const SETTING_CLIENT_SECRET = "pauth_client_secret";
const SETTING_REDIRECT_URI = "pauth_redirect_uri";
const SETTING_ENABLED = "pauth_enabled";
const OIDC_STATE_KEY = "pauth_oidc_state";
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

function normalizeIssuer(issuer: string): string {
  return issuer.replace(/\/+$/, "");
}

export function pauthAuthorizeUrl(issuer: string): string {
  return `${normalizeIssuer(issuer)}/api/l2/authorize`;
}

export function pauthTokenUrl(issuer: string): string {
  return `${normalizeIssuer(issuer)}/api/l2/token`;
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
  await setSetting(env.DB, SETTING_ENABLED, "true");
}

export async function loadPauthConfig(env: Env): Promise<PauthConfig | null> {
  const [issuer, clientId, secretEnc, redirectUri, enabled] = await Promise.all(
    [
      getSetting(env.DB, SETTING_ISSUER),
      getSetting(env.DB, SETTING_CLIENT_ID),
      getSetting(env.DB, SETTING_CLIENT_SECRET),
      getSetting(env.DB, SETTING_REDIRECT_URI),
      getSetting(env.DB, SETTING_ENABLED),
    ]
  );
  if (
    enabled !== "true" &&
    enabled !== "1"
  ) {
    return null;
  }
  if (!issuer || !clientId || !secretEnc || !redirectUri) {
    return null;
  }
  const clientSecret = await decryptAesGcm(env.TOKEN_ENC_KEY, secretEnc);
  return { issuer, clientId, clientSecret, redirectUri };
}

export async function clearPauthConfig(
  db: D1Database
): Promise<"ok" | "cannot_remove_last_login_method" | "not_configured"> {
  if (!(await isPauthConfigured(db))) {
    return "not_configured";
  }

  const [passwordEnabled, passkeyConfigured] = await Promise.all([
    isPasswordLoginEnabled(db),
    isPasskeyConfigured(db),
  ]);
  if (!passwordEnabled && !passkeyConfigured) {
    return "cannot_remove_last_login_method";
  }

  await deleteSetting(db, SETTING_ENABLED);
  await deleteSetting(db, SETTING_ISSUER);
  await deleteSetting(db, SETTING_CLIENT_ID);
  await deleteSetting(db, SETTING_CLIENT_SECRET);
  await deleteSetting(db, SETTING_REDIRECT_URI);
  return "ok";
}

export async function beginPauthLogin(
  env: Env
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const config = await loadPauthConfig(env);
  if (!config) {
    return { ok: false, error: "pauth_not_configured" };
  }

  const state = crypto.randomUUID();
  await setEphemeralSetting(env.DB, OIDC_STATE_KEY, state, OIDC_STATE_TTL_SECONDS);

  const url = new URL(pauthAuthorizeUrl(config.issuer));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("scope", "openid");
  url.searchParams.set("state", state);
  return { ok: true, url: url.toString() };
}

export async function exchangePauthCode(
  env: Env,
  code: string,
  state: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const expected = await consumeEphemeralSetting(env.DB, OIDC_STATE_KEY);
  if (!expected || expected !== state) {
    return { ok: false, error: "invalid_state" };
  }

  const config = await loadPauthConfig(env);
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

  // Access token is short-lived; we only need a successful exchange to prove
  // the OIDC login. Local admin session is the long-lived credential.
  try {
    const json = (await tokenRes.json()) as { access_token?: string };
    if (!json.access_token) {
      return { ok: false, error: "token_exchange_failed" };
    }
  } catch {
    return { ok: false, error: "token_exchange_failed" };
  }

  return { ok: true };
}
