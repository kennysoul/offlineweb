import { Hono } from "hono";
import { setCookie } from "hono/cookie";
import type { Env } from "../env";
import {
  decryptAesGcm,
  encryptAesGcm,
  hashPassword,
  sha256Hex,
  verifyPassword,
} from "../lib/crypto";
import { validatePassword } from "../lib/password";
import {
  createUserRegistrationOptions,
  deletePasskeyForUser,
  listPasskeysForUser,
  verifyAndStoreUserRegistration,
} from "../lib/passkey";
import type { RegistrationResponseJSON } from "../lib/webauthn";
import {
  beginOidcBind,
  OIDC_ATTEMPT_COOKIE,
  oidcAttemptCookieOptions,
  unbindUserOidc,
} from "../services/oidc";
import { isOidcConfigured } from "../lib/system-state";
import {
  requireUser,
  type UserVariables,
} from "../middleware/user-session";

const userWeb = new Hono<{ Bindings: Env; Variables: UserVariables }>();

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

userWeb.get("/user/api/me", requireUser, async (c) => {
  const u = c.get("webUser");
  const passkeys = await listPasskeysForUser(c.env.DB, u.id);
  return c.json({
    id: u.id,
    name: u.name,
    role: "user",
    path_id: u.path_id,
    path_alias: u.path_alias,
    web_login_enabled: true,
    password_login_enabled: u.password_login_enabled === 1,
    has_password: u.has_password,
    oidc_bound: Boolean(u.oidc_sub),
    passkey_count: passkeys.length,
  });
});

userWeb.post("/user/api/password-login", requireUser, async (c) => {
  let body: { enabled?: boolean };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  if (typeof body.enabled !== "boolean") {
    return c.json({ error: "enabled_required" }, 400);
  }

  const userId = c.get("userId");
  if (!body.enabled) {
    const passkeys = await listPasskeysForUser(c.env.DB, userId);
    const u = c.get("webUser");
    const oidcOk = Boolean(u.oidc_sub) && (await isOidcConfigured(c.env.DB));
    if (passkeys.length === 0 && !oidcOk) {
      return c.json({ error: "cannot_remove_last_login_method" }, 400);
    }
  }

  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `UPDATE api_users SET password_login_enabled = ?1, updated_at = ?2 WHERE id = ?3`
  )
    .bind(body.enabled ? 1 : 0, now, userId)
    .run();

  return c.json({ ok: true, password_login_enabled: body.enabled });
});

userWeb.post("/user/api/password", requireUser, async (c) => {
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

  const userId = c.get("userId");
  const row = await c.env.DB.prepare(
    `SELECT password_hash, password_salt FROM api_users WHERE id = ?1`
  )
    .bind(userId)
    .first<{ password_hash: string | null; password_salt: string | null }>();
  if (!row?.password_hash || !row.password_salt) {
    return c.json({ error: "password_not_set" }, 400);
  }
  const ok = await verifyPassword(
    currentPassword,
    row.password_hash,
    row.password_salt
  );
  if (!ok) {
    return c.json({ error: "current_password_incorrect" }, 401);
  }

  const { hashB64, saltB64 } = await hashPassword(newPassword);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `UPDATE api_users
     SET password_hash = ?1, password_salt = ?2, updated_at = ?3 WHERE id = ?4`
  )
    .bind(hashB64, saltB64, now, userId)
    .run();

  return c.json({ ok: true });
});

userWeb.get("/user/api/token", requireUser, async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT token_enc FROM api_users WHERE id = ?1`
  )
    .bind(c.get("userId"))
    .first<{ token_enc: string | null }>();
  if (!row?.token_enc) return c.json({ error: "token_not_set" }, 404);
  try {
    const token = await decryptAesGcm(c.env.TOKEN_ENC_KEY, row.token_enc);
    return c.json({ token });
  } catch {
    return c.json({ error: "token_decrypt_failed" }, 500);
  }
});

userWeb.post("/user/api/token", requireUser, async (c) => {
  const token = generateToken();
  const tokenHash = await sha256Hex(token);
  const tokenEnc = await encryptAesGcm(c.env.TOKEN_ENC_KEY, token);
  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `UPDATE api_users SET token_hash = ?1, token_enc = ?2, updated_at = ?3 WHERE id = ?4`
  )
    .bind(tokenHash, tokenEnc, now, c.get("userId"))
    .run();
  return c.json({ token });
});

userWeb.get("/user/api/passkeys", requireUser, async (c) => {
  const rows = await listPasskeysForUser(c.env.DB, c.get("userId"));
  return c.json({
    passkeys: rows.map((p) => ({
      id: p.id,
      name: p.name,
      created_at: p.created_at ?? 0,
    })),
  });
});

userWeb.post("/user/api/passkey/register/options", requireUser, async (c) => {
  const u = c.get("webUser");
  const options = await createUserRegistrationOptions(
    c.env,
    u.id,
    u.name,
    c.req.url
  );
  return c.json(options);
});

userWeb.post("/user/api/passkey/register/verify", requireUser, async (c) => {
  let body: RegistrationResponseJSON & { name?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const name = typeof body.name === "string" ? body.name : "";
  const result = await verifyAndStoreUserRegistration(
    c.env,
    c.get("userId"),
    c.req.url,
    body,
    name
  );
  if (!result.ok) return c.json({ error: result.error }, 400);
  return c.json({ ok: true, id: result.id });
});

userWeb.delete("/user/api/passkey/:id", requireUser, async (c) => {
  const result = await deletePasskeyForUser(
    c.env.DB,
    c.get("userId"),
    c.req.param("id")
  );
  if (result === "not_found") return c.json({ error: "not_found" }, 404);
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  return c.json({ ok: true });
});

userWeb.get("/user/api/oidc/bind", requireUser, async (c) => {
  const result = await beginOidcBind(c.env, { userId: c.get("userId") });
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

userWeb.delete("/user/api/oidc", requireUser, async (c) => {
  const result = await unbindUserOidc(c.env.DB, c.get("userId"));
  if (result === "not_found") return c.json({ error: "not_found" }, 404);
  if (result === "not_bound") return c.json({ error: "oidc_not_bound" }, 400);
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  return c.json({ ok: true });
});

export default userWeb;
