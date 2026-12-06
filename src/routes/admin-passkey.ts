import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "../env";
import { enforceLoginRateLimit } from "../lib/login-rate-limit";
import {
  createAuthenticationOptions,
  createRegistrationOptions,
  deletePasskeyForAdmin,
  listPasskeysForAdmin,
  PASSKEY_AUTH_ATTEMPT_COOKIE,
  passkeyAttemptCookieOptions,
  verifyAndStoreRegistration,
  verifyAuthentication,
} from "../lib/passkey";
import type {
  AuthenticationResponseJSON,
  RegistrationResponseJSON,
} from "../lib/webauthn";
import {
  ADMIN_SESSION_COOKIE,
  USER_SESSION_COOKIE,
  createAdminSession,
  createUserSession,
  sessionCookieOptions,
} from "../lib/session";
import { requireAdmin, type AdminVariables } from "../middleware/admin-session";

const adminPasskey = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

adminPasskey.get("/admin/api/passkeys", requireAdmin, async (c) => {
  const adminId = c.get("adminId");
  const rows = await listPasskeysForAdmin(c.env.DB, adminId);
  return c.json({
    passkeys: rows.map((p) => ({
      id: p.id,
      name: p.name,
      created_at: p.created_at ?? 0,
    })),
  });
});

adminPasskey.post(
  "/admin/api/passkey/register/options",
  requireAdmin,
  async (c) => {
    const adminId = c.get("adminId");
    const admin = await c.env.DB.prepare(
      "SELECT username FROM admins WHERE id = ?1"
    )
      .bind(adminId)
      .first<{ username: string }>();
    if (!admin) {
      return c.json({ error: "admin_not_found" }, 404);
    }

    const options = await createRegistrationOptions(
      c.env,
      adminId,
      admin.username,
      c.req.url
    );
    return c.json(options);
  }
);

adminPasskey.post(
  "/admin/api/passkey/register/verify",
  requireAdmin,
  async (c) => {
    const adminId = c.get("adminId");
    let body: RegistrationResponseJSON & { name?: string };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }

    const name = typeof body.name === "string" ? body.name : "";
    const result = await verifyAndStoreRegistration(
      c.env,
      adminId,
      c.req.url,
      body,
      name
    );
    if (!result.ok) {
      return c.json({ error: result.error }, 400);
    }
    return c.json({ ok: true, id: result.id });
  }
);

adminPasskey.post("/admin/api/login/passkey/options", async (c) => {
  const limited = await enforceLoginRateLimit(c, { ipOnly: true });
  if (limited) return limited;

  const result = await createAuthenticationOptions(c.env, c.req.url);
  if ("error" in result) {
    return c.json({ error: result.error }, 400);
  }
  setCookie(
    c,
    PASSKEY_AUTH_ATTEMPT_COOKIE,
    result.attemptId,
    passkeyAttemptCookieOptions()
  );
  return c.json(result.options);
});

adminPasskey.post("/admin/api/login/passkey/verify", async (c) => {
  const limited = await enforceLoginRateLimit(c, { ipOnly: true });
  if (limited) return limited;

  let body: AuthenticationResponseJSON;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const attemptId = getCookie(c, PASSKEY_AUTH_ATTEMPT_COOKIE) ?? "";
  deleteCookie(c, PASSKEY_AUTH_ATTEMPT_COOKIE, passkeyAttemptCookieOptions());

  const result = await verifyAuthentication(
    c.env,
    c.req.url,
    body,
    attemptId
  );
  if (!result.ok) {
    return c.json({ error: result.error }, 401);
  }

  if (result.subject.role === "admin") {
    deleteCookie(c, USER_SESSION_COOKIE, sessionCookieOptions());
    const sessionId = await createAdminSession(c.env, result.subject.adminId);
    setCookie(c, ADMIN_SESSION_COOKIE, sessionId, sessionCookieOptions());
  } else {
    deleteCookie(c, ADMIN_SESSION_COOKIE, sessionCookieOptions());
    const sessionId = await createUserSession(c.env, result.subject.userId);
    setCookie(c, USER_SESSION_COOKIE, sessionId, sessionCookieOptions());
  }
  return c.json({ ok: true, role: result.subject.role });
});

adminPasskey.delete("/admin/api/passkey/:id", requireAdmin, async (c) => {
  const adminId = c.get("adminId");
  const passkeyId = c.req.param("id");
  const result = await deletePasskeyForAdmin(c.env.DB, adminId, passkeyId);
  if (result === "not_found") {
    return c.json({ error: "not_found" }, 404);
  }
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  return c.json({ ok: true });
});

export default adminPasskey;
