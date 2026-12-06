import { Hono } from "hono";
import type { Env } from "../env";
import {
  decryptAesGcm,
  encryptAesGcm,
  hashPassword,
  sha256Hex,
} from "../lib/crypto";
import { validatePassword } from "../lib/password";
import {
  deletePasskeyForUser,
  listPasskeysForAdmin,
  listPasskeysForUser,
} from "../lib/passkey";
import { getSetting } from "../lib/settings";
import {
  isOidcConfigured,
  isPasswordLoginEnabled,
} from "../lib/system-state";
import {
  requireAdmin,
  type AdminVariables,
} from "../middleware/admin-session";
import { unbindUserOidc } from "../services/oidc";

type UserRow = {
  id: string;
  name: string;
  path_id: string;
  path_alias: string;
  enabled: number;
  web_login_enabled: number | null;
  password_login_enabled: number | null;
  password_hash: string | null;
  oidc_sub: string | null;
  created_at: number;
  updated_at: number;
};

type AdminRow = {
  id: string;
  username: string;
  password_hash: string;
  path_id: string | null;
  path_alias: string | null;
  token_enc: string | null;
  created_at: number;
  updated_at: number;
};

export type PublicUser = {
  id: string;
  name: string;
  role: "admin" | "user";
  path_id: string;
  path_alias: string;
  enabled: boolean;
  web_login_enabled: boolean;
  password_login_enabled: boolean;
  has_password: boolean;
  passkey_count: number;
  oidc_bound: boolean;
  created_at: number;
  updated_at: number;
};

const USER_SELECT =
  `SELECT id, name, path_id, path_alias, enabled, web_login_enabled,
          password_login_enabled, password_hash, oidc_sub, created_at, updated_at
   FROM api_users`;

const ADMIN_SELECT =
  `SELECT id, username, password_hash, path_id, path_alias, token_enc,
          created_at, updated_at
   FROM admins`;

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function findAdmin(
  db: D1Database,
  id: string
): Promise<AdminRow | null> {
  return (
    (await db
      .prepare(`${ADMIN_SELECT} WHERE id = ?1`)
      .bind(id)
      .first<AdminRow>()) ?? null
  );
}

async function findUser(
  db: D1Database,
  id: string
): Promise<UserRow | null> {
  return (
    (await db
      .prepare(`${USER_SELECT} WHERE id = ?1`)
      .bind(id)
      .first<UserRow>()) ?? null
  );
}

async function enrichPublicUsers(
  db: D1Database,
  admins: AdminRow[],
  users: UserRow[]
): Promise<PublicUser[]> {
  const [sysPasswordOn, oidcReady, boundAdminId, adminPkRows, userPkRows] =
    await Promise.all([
      isPasswordLoginEnabled(db),
      isOidcConfigured(db),
      getSetting(db, "oidc_bound_admin_id").then(
        async (v) => v ?? (await getSetting(db, "pauth_bound_admin_id"))
      ),
      db
        .prepare(
          `SELECT admin_id AS id, COUNT(*) AS n FROM admin_passkeys GROUP BY admin_id`
        )
        .all<{ id: string; n: number }>(),
      db
        .prepare(
          `SELECT user_id AS id, COUNT(*) AS n FROM user_passkeys GROUP BY user_id`
        )
        .all<{ id: string; n: number }>(),
    ]);

  const adminPk = new Map(
    (adminPkRows.results ?? []).map((r) => [r.id, Number(r.n)])
  );
  const userPk = new Map(
    (userPkRows.results ?? []).map((r) => [r.id, Number(r.n)])
  );

  const out: PublicUser[] = [];
  for (const row of admins) {
    out.push({
      id: row.id,
      name: row.username,
      role: "admin",
      path_id: row.path_id ?? "",
      path_alias: row.path_alias ?? "",
      enabled: true,
      web_login_enabled: true,
      password_login_enabled: sysPasswordOn,
      has_password: Boolean(row.password_hash),
      passkey_count: adminPk.get(row.id) ?? 0,
      oidc_bound: oidcReady && boundAdminId === row.id,
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }
  for (const row of users) {
    out.push({
      id: row.id,
      name: row.name,
      role: "user",
      path_id: row.path_id,
      path_alias: row.path_alias ?? "",
      enabled: row.enabled === 1,
      web_login_enabled: (row.web_login_enabled ?? 0) === 1,
      password_login_enabled: (row.password_login_enabled ?? 1) === 1,
      has_password: Boolean(row.password_hash),
      passkey_count: userPk.get(row.id) ?? 0,
      oidc_bound: Boolean(row.oidc_sub),
      created_at: row.created_at,
      updated_at: row.updated_at,
    });
  }
  return out;
}

async function publicUserById(
  db: D1Database,
  id: string
): Promise<PublicUser | null> {
  const admin = await findAdmin(db, id);
  if (admin) {
    const [u] = await enrichPublicUsers(db, [admin], []);
    return u ?? null;
  }
  const user = await findUser(db, id);
  if (!user) return null;
  const [u] = await enrichPublicUsers(db, [], [user]);
  return u ?? null;
}

const adminUsers = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

adminUsers.post("/admin/api/users", requireAdmin, async (c) => {
  let body: {
    name?: string;
    path_id?: string;
    path_alias?: string;
    password?: string;
    web_login_enabled?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const name = body.name?.trim() ?? "";
  const pathId = body.path_id?.trim() ?? "";
  const pathAlias = body.path_alias?.trim() ?? "";
  const password = body.password ?? "";
  const webLogin = body.web_login_enabled === true;
  if (!name) {
    return c.json({ error: "name_required" }, 400);
  }
  if (webLogin && !password) {
    return c.json({ error: "password_required_for_web_login" }, 400);
  }
  if (!webLogin && password) {
    return c.json({ error: "password_requires_web_login" }, 400);
  }
  if (password) {
    const strength = validatePassword(password);
    if (!strength.ok) {
      return c.json({ error: strength.error }, 400);
    }
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const token = generateToken();
  const tokenHash = await sha256Hex(token);
  const tokenEnc = await encryptAesGcm(c.env.TOKEN_ENC_KEY, token);

  let passwordHash: string | null = null;
  let passwordSalt: string | null = null;
  if (password) {
    const hashed = await hashPassword(password);
    passwordHash = hashed.hashB64;
    passwordSalt = hashed.saltB64;
  }

  await c.env.DB.prepare(
    `INSERT INTO api_users (
       id, name, path_id, path_alias, enabled,
       token_hash, token_enc, password_hash, password_salt,
       web_login_enabled, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`
  )
    .bind(
      id,
      name,
      pathId,
      pathAlias,
      tokenHash,
      tokenEnc,
      passwordHash,
      passwordSalt,
      webLogin ? 1 : 0,
      now
    )
    .run();

  const pub = await publicUserById(c.env.DB, id);
  if (!pub) return c.json({ error: "create_failed" }, 500);
  return c.json({ ...pub, token });
});

adminUsers.get("/admin/api/users", requireAdmin, async (c) => {
  const { results: admins } = await c.env.DB.prepare(
    `${ADMIN_SELECT} ORDER BY created_at ASC`
  ).all<AdminRow>();
  const { results: users } = await c.env.DB.prepare(
    `${USER_SELECT} ORDER BY created_at ASC`
  ).all<UserRow>();

  const list = await enrichPublicUsers(c.env.DB, admins ?? [], users ?? []);
  return c.json({ users: list });
});

adminUsers.patch("/admin/api/users/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  let body: {
    name?: string;
    path_id?: string;
    path_alias?: string;
    enabled?: boolean;
    web_login_enabled?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const admin = await findAdmin(c.env.DB, id);
  if (admin) {
    const name =
      typeof body.name === "string" ? body.name.trim() : admin.username;
    const pathId =
      typeof body.path_id === "string"
        ? body.path_id.trim()
        : (admin.path_id ?? "");
    const pathAlias =
      typeof body.path_alias === "string"
        ? body.path_alias.trim()
        : (admin.path_alias ?? "");
    if (!name) return c.json({ error: "name_required" }, 400);
    if (typeof body.enabled === "boolean" && body.enabled === false) {
      return c.json({ error: "cannot_disable_admin" }, 400);
    }
    if (
      typeof body.web_login_enabled === "boolean" &&
      body.web_login_enabled === false
    ) {
      return c.json({ error: "cannot_disable_admin_web_login" }, 400);
    }
    const now = Math.floor(Date.now() / 1000);
    await c.env.DB.prepare(
      `UPDATE admins
       SET username = ?1, path_id = ?2, path_alias = ?3, updated_at = ?4
       WHERE id = ?5`
    )
      .bind(name, pathId, pathAlias, now, id)
      .run();
    const pub = await publicUserById(c.env.DB, id);
    if (!pub) return c.json({ error: "not_found" }, 404);
    return c.json(pub);
  }

  const existing = await findUser(c.env.DB, id);
  if (!existing) return c.json({ error: "not_found" }, 404);

  const name =
    typeof body.name === "string" ? body.name.trim() : existing.name;
  const pathId =
    typeof body.path_id === "string"
      ? body.path_id.trim()
      : existing.path_id;
  const pathAlias =
    typeof body.path_alias === "string"
      ? body.path_alias.trim()
      : (existing.path_alias ?? "");
  const enabled =
    typeof body.enabled === "boolean"
      ? body.enabled
        ? 1
        : 0
      : existing.enabled;
  const webLogin =
    typeof body.web_login_enabled === "boolean"
      ? body.web_login_enabled
        ? 1
        : 0
      : (existing.web_login_enabled ?? 0);

  if (!name) {
    return c.json({ error: "name_required" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  // Disabling Web login only flips the flag — keep password for later re-enable.
  await c.env.DB.prepare(
    `UPDATE api_users
     SET name = ?1, path_id = ?2, path_alias = ?3, enabled = ?4,
         web_login_enabled = ?5, updated_at = ?6
     WHERE id = ?7`
  )
    .bind(name, pathId, pathAlias, enabled, webLogin, now, id)
    .run();

  const pub = await publicUserById(c.env.DB, id);
  if (!pub) return c.json({ error: "not_found" }, 404);
  return c.json(pub);
});

adminUsers.delete("/admin/api/users/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (await findAdmin(c.env.DB, id)) {
    return c.json({ error: "cannot_delete_admin" }, 400);
  }
  const existing = await findUser(c.env.DB, id);
  if (!existing) return c.json({ error: "not_found" }, 404);

  await c.env.DB.prepare(`DELETE FROM api_users WHERE id = ?1`).bind(id).run();
  return c.json({ ok: true });
});

adminUsers.post("/admin/api/users/:id/token", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const token = generateToken();
  const tokenHash = await sha256Hex(token);
  const tokenEnc = await encryptAesGcm(c.env.TOKEN_ENC_KEY, token);
  const now = Math.floor(Date.now() / 1000);

  const admin = await findAdmin(c.env.DB, id);
  if (admin) {
    await c.env.DB.prepare(
      `UPDATE admins SET token_hash = ?1, token_enc = ?2, updated_at = ?3 WHERE id = ?4`
    )
      .bind(tokenHash, tokenEnc, now, id)
      .run();
    return c.json({ token });
  }

  const existing = await findUser(c.env.DB, id);
  if (!existing) return c.json({ error: "not_found" }, 404);

  await c.env.DB.prepare(
    `UPDATE api_users SET token_hash = ?1, token_enc = ?2, updated_at = ?3 WHERE id = ?4`
  )
    .bind(tokenHash, tokenEnc, now, id)
    .run();

  return c.json({ token });
});

adminUsers.get("/admin/api/users/:id/token", requireAdmin, async (c) => {
  const id = c.req.param("id");

  const admin = await findAdmin(c.env.DB, id);
  if (admin) {
    if (!admin.token_enc) return c.json({ error: "token_not_set" }, 404);
    try {
      const token = await decryptAesGcm(c.env.TOKEN_ENC_KEY, admin.token_enc);
      return c.json({ token });
    } catch {
      return c.json({ error: "token_decrypt_failed" }, 500);
    }
  }

  const row = await c.env.DB.prepare(
    `SELECT token_enc FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<{ token_enc: string | null }>();
  if (!row) return c.json({ error: "not_found" }, 404);
  if (!row.token_enc) return c.json({ error: "token_not_set" }, 404);

  try {
    const token = await decryptAesGcm(c.env.TOKEN_ENC_KEY, row.token_enc);
    return c.json({ token });
  } catch {
    return c.json({ error: "token_decrypt_failed" }, 500);
  }
});

adminUsers.post("/admin/api/users/:id/password", requireAdmin, async (c) => {
  const id = c.req.param("id");
  let body: { password?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const password = body.password ?? "";
  if (!password) {
    return c.json({ error: "password_required" }, 400);
  }
  const strength = validatePassword(password);
  if (!strength.ok) {
    return c.json({ error: strength.error }, 400);
  }

  const { hashB64, saltB64 } = await hashPassword(password);
  const now = Math.floor(Date.now() / 1000);

  const admin = await findAdmin(c.env.DB, id);
  if (admin) {
    await c.env.DB.prepare(
      `UPDATE admins
       SET password_hash = ?1, password_salt = ?2, updated_at = ?3
       WHERE id = ?4`
    )
      .bind(hashB64, saltB64, now, id)
      .run();
    return c.json({ ok: true });
  }

  const existing = await findUser(c.env.DB, id);
  if (!existing) return c.json({ error: "not_found" }, 404);

  await c.env.DB.prepare(
    `UPDATE api_users
     SET password_hash = ?1, password_salt = ?2, updated_at = ?3
     WHERE id = ?4`
  )
    .bind(hashB64, saltB64, now, id)
    .run();

  return c.json({ ok: true });
});

/** Toggle password-login flag for a web user (not admin). */
adminUsers.post(
  "/admin/api/users/:id/password-login",
  requireAdmin,
  async (c) => {
    const id = c.req.param("id");
    let body: { enabled?: boolean };
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: "invalid_json" }, 400);
    }
    if (typeof body.enabled !== "boolean") {
      return c.json({ error: "enabled_required" }, 400);
    }
    if (await findAdmin(c.env.DB, id)) {
      return c.json({ error: "use_admin_password_login_endpoint" }, 400);
    }
    const existing = await findUser(c.env.DB, id);
    if (!existing) return c.json({ error: "not_found" }, 404);
    if ((existing.web_login_enabled ?? 0) !== 1) {
      return c.json({ error: "web_login_required_for_password" }, 400);
    }

    if (!body.enabled) {
      const passkeys = await listPasskeysForUser(c.env.DB, id);
      const oidcOk =
        Boolean(existing.oidc_sub) && (await isOidcConfigured(c.env.DB));
      if (passkeys.length === 0 && !oidcOk) {
        return c.json({ error: "cannot_remove_last_login_method" }, 400);
      }
    }

    const now = Math.floor(Date.now() / 1000);
    await c.env.DB.prepare(
      `UPDATE api_users SET password_login_enabled = ?1, updated_at = ?2 WHERE id = ?3`
    )
      .bind(body.enabled ? 1 : 0, now, id)
      .run();

    const pub = await publicUserById(c.env.DB, id);
    return c.json({ ok: true, user: pub });
  }
);

adminUsers.get("/admin/api/users/:id/passkeys", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (await findAdmin(c.env.DB, id)) {
    const passkeys = await listPasskeysForAdmin(c.env.DB, id);
    return c.json({
      passkeys: passkeys.map((p) => ({
        id: p.id,
        name: p.name,
        created_at: p.created_at ?? 0,
      })),
    });
  }
  if (!(await findUser(c.env.DB, id))) {
    return c.json({ error: "not_found" }, 404);
  }
  const passkeys = await listPasskeysForUser(c.env.DB, id);
  return c.json({
    passkeys: passkeys.map((p) => ({
      id: p.id,
      name: p.name,
      created_at: p.created_at ?? 0,
    })),
  });
});

adminUsers.delete(
  "/admin/api/users/:id/passkeys/:pkId",
  requireAdmin,
  async (c) => {
    const id = c.req.param("id");
    const pkId = c.req.param("pkId");
    if (await findAdmin(c.env.DB, id)) {
      return c.json({ error: "use_admin_passkey_endpoint" }, 400);
    }
    if (!(await findUser(c.env.DB, id))) {
      return c.json({ error: "not_found" }, 404);
    }
    const result = await deletePasskeyForUser(c.env.DB, id, pkId);
    if (result === "not_found") return c.json({ error: "not_found" }, 404);
    if (result === "cannot_remove_last_login_method") {
      return c.json({ error: "cannot_remove_last_login_method" }, 400);
    }
    return c.json({ ok: true });
  }
);

adminUsers.delete("/admin/api/users/:id/oidc", requireAdmin, async (c) => {
  const id = c.req.param("id");
  if (await findAdmin(c.env.DB, id)) {
    return c.json({ error: "use_admin_oidc_unbind_endpoint" }, 400);
  }
  const result = await unbindUserOidc(c.env.DB, id);
  if (result === "not_found") return c.json({ error: "not_found" }, 404);
  if (result === "not_bound") return c.json({ error: "oidc_not_bound" }, 400);
  if (result === "cannot_remove_last_login_method") {
    return c.json({ error: "cannot_remove_last_login_method" }, 400);
  }
  return c.json({ ok: true });
});

export default adminUsers;
