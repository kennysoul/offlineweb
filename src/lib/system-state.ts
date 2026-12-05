import { getSetting } from "./settings";

export type SystemStateResponse = {
  state: "NEEDS_SETUP" | "ACTIVE";
  passwordLoginEnabled: boolean;
  passkeyConfigured: boolean;
  /** True only after successful in-app pauth identity bind. */
  pauthConfigured: boolean;
  /** OIDC client credentials saved (may be unbound / not yet enabled). */
  pauthClientConfigured: boolean;
};

export async function isPasswordLoginEnabled(db: D1Database): Promise<boolean> {
  const val = await getSetting(db, "password_login_enabled");
  if (val === null) return true;
  return val !== "false" && val !== "0";
}

export async function isPasskeyConfigured(db: D1Database): Promise<boolean> {
  const row = await db
    .prepare("SELECT COUNT(*) AS n FROM admin_passkeys")
    .first<{ n: number }>();
  return (row?.n ?? 0) > 0;
}

export async function isPauthConfigured(db: D1Database): Promise<boolean> {
  // Enabled only after successful bind callback — not merely on PUT config.
  const [enabled, boundSub] = await Promise.all([
    getSetting(db, "pauth_enabled"),
    getSetting(db, "pauth_bound_sub"),
  ]);
  const enabledOk = enabled === "true" || enabled === "1";
  return enabledOk && !!boundSub;
}

export async function hasPauthClientConfig(db: D1Database): Promise<boolean> {
  const [issuer, clientId, secretEnc, redirectUri] = await Promise.all([
    getSetting(db, "pauth_issuer"),
    getSetting(db, "pauth_client_id"),
    getSetting(db, "pauth_client_secret"),
    getSetting(db, "pauth_redirect_uri"),
  ]);
  return !!(issuer && clientId && secretEnc && redirectUri);
}

export async function getSystemState(db: D1Database): Promise<SystemStateResponse> {
  const adminRow = await db
    .prepare("SELECT COUNT(*) AS n FROM admins")
    .first<{ n: number }>();
  const hasAdmin = (adminRow?.n ?? 0) > 0;

  const [
    passwordLoginEnabled,
    passkeyConfigured,
    pauthConfigured,
    pauthClientConfigured,
  ] = await Promise.all([
    isPasswordLoginEnabled(db),
    isPasskeyConfigured(db),
    isPauthConfigured(db),
    hasPauthClientConfig(db),
  ]);

  return {
    state: hasAdmin ? "ACTIVE" : "NEEDS_SETUP",
    passwordLoginEnabled,
    passkeyConfigured,
    pauthConfigured,
    pauthClientConfigured,
  };
}
