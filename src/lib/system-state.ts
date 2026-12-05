import { getSetting } from "./settings";

export type SystemStateResponse = {
  state: "NEEDS_SETUP" | "ACTIVE";
  passwordLoginEnabled: boolean;
  passkeyConfigured: boolean;
  pauthConfigured: boolean;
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
  // Only treat pauth as an alternate login when explicitly enabled.
  // Issuer-only settings are not sufficient until real binding exists.
  const enabled = await getSetting(db, "pauth_enabled");
  return enabled === "true" || enabled === "1";
}

export async function getSystemState(db: D1Database): Promise<SystemStateResponse> {
  const adminRow = await db
    .prepare("SELECT COUNT(*) AS n FROM admins")
    .first<{ n: number }>();
  const hasAdmin = (adminRow?.n ?? 0) > 0;

  const [passwordLoginEnabled, passkeyConfigured, pauthConfigured] =
    await Promise.all([
      isPasswordLoginEnabled(db),
      isPasskeyConfigured(db),
      isPauthConfigured(db),
    ]);

  return {
    state: hasAdmin ? "ACTIVE" : "NEEDS_SETUP",
    passwordLoginEnabled,
    passkeyConfigured,
    pauthConfigured,
  };
}
