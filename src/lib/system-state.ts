import { getSetting } from "./settings";

export type SystemStateResponse = {
  state: "NEEDS_SETUP" | "ACTIVE";
  passwordLoginEnabled: boolean;
  passkeyConfigured: boolean;
  /** True only after successful in-app OIDC identity bind. */
  oidcConfigured: boolean;
  /** OIDC client credentials saved (may be unbound / not yet enabled). */
  oidcClientConfigured: boolean;
};

async function getSettingWithLegacy(
  db: D1Database,
  oidcKey: string
): Promise<string | null> {
  const current = await getSetting(db, oidcKey);
  if (current !== null) return current;
  const legacy = "pauth_" + oidcKey.slice("oidc_".length);
  return getSetting(db, legacy);
}

export async function isPasswordLoginEnabled(db: D1Database): Promise<boolean> {
  const val = await getSetting(db, "password_login_enabled");
  if (val === null) return true;
  return val !== "false" && val !== "0";
}

export async function isPasskeyConfigured(db: D1Database): Promise<boolean> {
  const [adminRow, userRow] = await Promise.all([
    db.prepare("SELECT COUNT(*) AS n FROM admin_passkeys").first<{ n: number }>(),
    db
      .prepare("SELECT COUNT(*) AS n FROM user_passkeys")
      .first<{ n: number }>()
      .catch(() => ({ n: 0 })),
  ]);
  return (adminRow?.n ?? 0) + (userRow?.n ?? 0) > 0;
}

export async function isOidcConfigured(db: D1Database): Promise<boolean> {
  // Enabled only after successful bind callback — not merely on PUT config.
  const [enabled, boundSub] = await Promise.all([
    getSettingWithLegacy(db, "oidc_enabled"),
    getSettingWithLegacy(db, "oidc_bound_sub"),
  ]);
  const enabledOk = enabled === "true" || enabled === "1";
  return enabledOk && !!boundSub;
}

export async function hasOidcClientConfig(db: D1Database): Promise<boolean> {
  const [issuer, clientId, secretEnc, redirectUri] = await Promise.all([
    getSettingWithLegacy(db, "oidc_issuer"),
    getSettingWithLegacy(db, "oidc_client_id"),
    getSettingWithLegacy(db, "oidc_client_secret"),
    getSettingWithLegacy(db, "oidc_redirect_uri"),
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
    oidcConfigured,
    oidcClientConfigured,
  ] = await Promise.all([
    isPasswordLoginEnabled(db),
    isPasskeyConfigured(db),
    isOidcConfigured(db),
    hasOidcClientConfig(db),
  ]);

  return {
    state: hasAdmin ? "ACTIVE" : "NEEDS_SETUP",
    passwordLoginEnabled,
    passkeyConfigured,
    oidcConfigured,
    oidcClientConfigured,
  };
}
