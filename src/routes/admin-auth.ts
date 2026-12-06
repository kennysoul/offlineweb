import { Hono } from "hono";
import { setCookie, getCookie, deleteCookie } from "hono/cookie";
import type { Env } from "../env";
import { hashPassword, verifyPassword } from "../lib/crypto";
import { enforceLoginRateLimit } from "../lib/login-rate-limit";
import { validatePassword } from "../lib/password";
import { setSetting } from "../lib/settings";
import {
  ADMIN_SESSION_COOKIE,
  USER_SESSION_COOKIE,
  createAdminSession,
  createUserSession,
  deleteAdminSession,
  deleteUserSession,
  sessionCookieOptions,
} from "../lib/session";
import {
  isPasswordLoginEnabled,
  isPasskeyConfigured,
  isOidcConfigured,
} from "../lib/system-state";
import { requireAdmin, type AdminVariables } from "../middleware/admin-session";
import {
  beginOidcBind,
  beginOidcLogin,
  clearOidcConfig,
  completeOidcCallback,
  getOidcAdminConfig,
  OIDC_ATTEMPT_COOKIE,
  oidcAttemptCookieOptions,
  saveOidcConfig,
  unbindAdminOidc,
} from "../services/oidc";

const adminAuth = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

let timingDummy: { hashB64: string; saltB64: string } | null = null;

async function verifyAgainstTimingDummy(password: string): Promise<void> {
  if (!timingDummy) {
    timingDummy = await hashPassword("__timing_dummy__");
  }
  await verifyPassword(password, timingDummy.hashB64, timingDummy.saltB64);
}

adminAuth.post("/admin/api/login/password", async (c) => {
  let body: { username?: string; password?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const username = body.username?.trim() ?? "";
  const password = body.password ?? "";
  if (!username || !password) {
    return c.json({ error: "username_and_password_required" }, 400);
  }

  const limited = await enforceLoginRateLimit(c, { username });
  if (limited) return limited;

  // Prefer admin match, then web-enabled API user (same login page).
  const admin = await c.env.DB.prepare(
    "SELECT id, password_hash, password_salt FROM admins WHERE username = ?1"
  )
    .bind(username)
    .first<{ id: string; password_hash: string; password_salt: string }>();

  if (admin) {
    const ok = await verifyPassword(
      password,
      admin.password_hash,
      admin.password_salt
    );
    if (!ok) {
      return c.json({ error: "invalid_credentials" }, 401);
    }
    if (!(await isPasswordLoginEnabled(c.env.DB))) {
      return c.json({ error: "password_login_disabled" }, 403);
    }
    deleteCookie(c, USER_SESSION_COOKIE, sessionCookieOptions());
    const sessionId = await createAdminSession(c.env, admin.id);
    setCookie(c, ADMIN_SESSION_COOKIE, sessionId, sessionCookieOptions());
    return c.json({ ok: true, role: "admin" });
  }

  const user = await c.env.DB.prepare(
    `SELECT id, password_hash, password_salt, enabled, web_login_enabled,
            password_login_enabled
     FROM api_users WHERE name = ?1`
  )
    .bind(username)
    .first<{
      id: string;
      password_hash: string | null;
      password_salt: string | null;
      enabled: number;
      web_login_enabled: number;
      password_login_enabled: number | null;
    }>();

  if (
    !user ||
    !user.password_hash ||
    !user.password_salt ||
    user.enabled !== 1 ||
    user.web_login_enabled !== 1
  ) {
    await verifyAgainstTimingDummy(password);
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const ok = await verifyPassword(
    password,
    user.password_hash,
    user.password_salt
  );
  if (!ok) {
    return c.json({ error: "invalid_credentials" }, 401);
  }
  if ((user.password_login_enabled ?? 1) !== 1) {
    return c.json({ error: "password_login_disabled" }, 403);
  }

  deleteCookie(c, ADMIN_SESSION_COOKIE, sessionCookieOptions());
  const sessionId = await createUserSession(c.env, user.id);
  setCookie(c, USER_SESSION_COOKIE, sessionId, sessionCookieOptions());
  return c.json({ ok: true, role: "user" });
});

adminAuth.post("/admin/api/logout", async (c) => {
  const adminSession = getCookie(c, ADMIN_SESSION_COOKIE);
  if (adminSession) {
    await deleteAdminSession(c.env, adminSession);
  }
  deleteCookie(c, ADMIN_SESSION_COOKIE, sessionCookieOptions());

  const userSession = getCookie(c, USER_SESSION_COOKIE);
  if (userSession) {
    await deleteUserSession(c.env, userSession);
  }
  deleteCookie(c, USER_SESSION_COOKIE, sessionCookieOptions());
  return c.json({ ok: true });
});

adminAuth.post(
  "/admin/api/security/password-login",
  requireAdmin,
  async (c) => {
    let body: { enabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }

    if (typeof body.enabled !== "boolean") {
      return c.json({ error: "enabled_required" }, 400);
    }

    if (body.enabled === false) {
      const [passkeyConfigured, oidcConfigured] = await Promise.all([
        isPasskeyConfigured(c.env.DB),
        isOidcConfigured(c.env.DB),
      ]);
      if (!passkeyConfigured && !oidcConfigured) {
        return c.json(
          { error: "cannot_disable_password_without_alternate" },
          400
        );
      }
    }

    await setSetting(
      c.env.DB,
      "password_login_enabled",
      body.enabled ? "true" : "false"
    );
    return c.json({ ok: true, enabled: body.enabled });
  }
);

adminAuth.post("/admin/api/security/password", requireAdmin, async (c) => {
  let body: { currentPassword?: string; newPassword?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const currentPassword = body.currentPassword ?? "";
  const newPassword = body.newPassword ?? "";
  if (!currentPassword || !newPassword) {
    return c.json({ error: "current_and_new_password_required" }, 400);
  }

  const strength = validatePassword(newPassword);
  if (!strength.ok) {
    return c.json({ error: strength.error }, 400);
  }

  const adminId = c.get("adminId");
  const admin = await c.env.DB.prepare(
    "SELECT password_hash, password_salt FROM admins WHERE id = ?1"
  )
    .bind(adminId)
    .first<{ password_hash: string; password_salt: string }>();
  if (!admin) {
    return c.json({ error: "not_found" }, 404);
  }

  const ok = await verifyPassword(
    currentPassword,
    admin.password_hash,
    admin.password_salt
  );
  if (!ok) {
    return c.json({ error: "current_password_incorrect" }, 401);
  }

  const { hashB64, saltB64 } = await hashPassword(newPassword);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    "UPDATE admins SET password_hash = ?1, password_salt = ?2, updated_at = ?3 WHERE id = ?4"
  )
    .bind(hashB64, saltB64, now, adminId)
    .run();

  return c.json({ ok: true });
});

adminAuth.get("/admin/api/security/oidc", requireAdmin, async (c) => {
  const cfg = await getOidcAdminConfig(c.env);
  return c.json({ ok: true, ...cfg });
});

adminAuth.put("/admin/api/security/oidc", requireAdmin, async (c) => {
  let body: {
    issuer?: string;
    clientId?: string;
    clientSecret?: string;
    redirectUri?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const issuer = body.issuer?.trim() ?? "";
  const clientId = body.clientId?.trim() ?? "";
  const clientSecret = body.clientSecret ?? "";
  const redirectUri = body.redirectUri?.trim() ?? "";
  if (!issuer || !clientId || !redirectUri) {
    return c.json({ error: "issuer_client_redirect_required" }, 400);
  }

  try {
    await saveOidcConfig(c.env, {
      issuer,
      clientId,
      clientSecret,
      redirectUri,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (msg === "discovery_failed" || msg === "discovery_invalid") {
      return c.json({ error: msg }, 400);
    }
    return c.json({ error: "incomplete_oidc_config" }, 400);
  }
  return c.json({ ok: true, enabled: false });
});

/** Reset global OIDC client config (and any admin bind). */
adminAuth.delete("/admin/api/security/oidc", requireAdmin, async (c) => {
  const result = await clearOidcConfig(c.env.DB);
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  if (result === "not_configured") {
    return c.json({ error: "oidc_not_configured" }, 400);
  }
  return c.json({ ok: true });
});

/** Start OIDC bind while an admin session is present (stores IdP sub on callback). */
adminAuth.get("/admin/api/security/oidc/bind", requireAdmin, async (c) => {
  const result = await beginOidcBind(c.env, { adminId: c.get("adminId") });
  if (!result.ok) {
    return c.json({ error: result.error }, 400);
  }
  setCookie(
    c,
    OIDC_ATTEMPT_COOKIE,
    result.attemptId,
    oidcAttemptCookieOptions()
  );
  return c.redirect(result.url, 302);
});

/** Unbind admin IdP identity only (keep global client credentials). */
adminAuth.delete("/admin/api/security/oidc/bind", requireAdmin, async (c) => {
  const result = await unbindAdminOidc(c.env.DB);
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  if (result === "not_bound") {
    return c.json({ error: "oidc_not_bound" }, 400);
  }
  return c.json({ ok: true });
});

adminAuth.get("/admin/api/login/oidc/start", async (c) => {
  const limited = await enforceLoginRateLimit(c, { ipOnly: true });
  if (limited) return limited;

  const result = await beginOidcLogin(c.env);
  if (!result.ok) {
    return c.json({ error: result.error }, 400);
  }
  setCookie(
    c,
    OIDC_ATTEMPT_COOKIE,
    result.attemptId,
    oidcAttemptCookieOptions()
  );
  return c.redirect(result.url, 302);
});

adminAuth.get("/auth/callback", async (c) => {
  const code = c.req.query("code") ?? "";
  const state = c.req.query("state") ?? "";
  if (!code || !state) {
    return c.json({ error: "code_and_state_required" }, 400);
  }

  const attemptId = getCookie(c, OIDC_ATTEMPT_COOKIE) ?? "";
  deleteCookie(c, OIDC_ATTEMPT_COOKIE, oidcAttemptCookieOptions());

  const completed = await completeOidcCallback(c.env, code, state, attemptId);
  if (!completed.ok) {
    return c.json({ error: completed.error }, 400);
  }

  if (completed.role === "admin") {
    deleteCookie(c, USER_SESSION_COOKIE, sessionCookieOptions());
    const sessionId = await createAdminSession(c.env, completed.adminId);
    setCookie(c, ADMIN_SESSION_COOKIE, sessionId, sessionCookieOptions());
  } else {
    deleteCookie(c, ADMIN_SESSION_COOKIE, sessionCookieOptions());
    const sessionId = await createUserSession(c.env, completed.userId);
    setCookie(c, USER_SESSION_COOKIE, sessionId, sessionCookieOptions());
  }
  return c.redirect("/", 302);
});

export default adminAuth;
