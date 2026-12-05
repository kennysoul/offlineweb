import { Hono } from "hono";
import { setCookie, getCookie, deleteCookie } from "hono/cookie";
import type { Env } from "../env";
import { hashPassword, verifyPassword } from "../lib/crypto";
import { setSetting } from "../lib/settings";
import {
  ADMIN_SESSION_COOKIE,
  createAdminSession,
  deleteAdminSession,
  sessionCookieOptions,
} from "../lib/session";
import {
  isPasswordLoginEnabled,
  isPasskeyConfigured,
  isPauthConfigured,
} from "../lib/system-state";
import { requireAdmin, type AdminVariables } from "../middleware/admin-session";

const adminAuth = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

let timingDummy: { hashB64: string; saltB64: string } | null = null;

async function verifyAgainstTimingDummy(password: string): Promise<void> {
  if (!timingDummy) {
    timingDummy = await hashPassword("__timing_dummy__");
  }
  await verifyPassword(password, timingDummy.hashB64, timingDummy.saltB64);
}

adminAuth.post("/admin/api/login/password", async (c) => {
  if (!(await isPasswordLoginEnabled(c.env.DB))) {
    return c.json({ error: "password_login_disabled" }, 403);
  }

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

  const admin = await c.env.DB.prepare(
    "SELECT id, password_hash, password_salt FROM admins WHERE username = ?1"
  )
    .bind(username)
    .first<{ id: string; password_hash: string; password_salt: string }>();

  if (!admin) {
    await verifyAgainstTimingDummy(password);
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const ok = await verifyPassword(
    password,
    admin.password_hash,
    admin.password_salt
  );
  if (!ok) {
    return c.json({ error: "invalid_credentials" }, 401);
  }

  const sessionId = await createAdminSession(c.env, admin.id);
  setCookie(c, ADMIN_SESSION_COOKIE, sessionId, sessionCookieOptions());
  return c.json({ ok: true });
});

adminAuth.post("/admin/api/logout", async (c) => {
  const sessionId = getCookie(c, ADMIN_SESSION_COOKIE);
  if (sessionId) {
    await deleteAdminSession(c.env, sessionId);
  }
  deleteCookie(c, ADMIN_SESSION_COOKIE, sessionCookieOptions());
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
      const [passkeyConfigured, pauthConfigured] = await Promise.all([
        isPasskeyConfigured(c.env.DB),
        isPauthConfigured(c.env.DB),
      ]);
      if (!passkeyConfigured && !pauthConfigured) {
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

export default adminAuth;
