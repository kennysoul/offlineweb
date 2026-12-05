import { Hono } from "hono";
import type { Env } from "../env";
import {
  decryptAesGcm,
  encryptAesGcm,
  sha256Hex,
} from "../lib/crypto";
import {
  requireAdmin,
  type AdminVariables,
} from "../middleware/admin-session";

type UserRow = {
  id: string;
  name: string;
  path_id: string;
  path_alias: string;
  enabled: number;
  created_at: number;
  updated_at: number;
};

function toPublic(row: UserRow) {
  return {
    id: row.id,
    name: row.name,
    path_id: row.path_id,
    path_alias: row.path_alias ?? "",
    enabled: row.enabled === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function generateToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const adminUsers = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

adminUsers.post("/admin/api/users", requireAdmin, async (c) => {
  let body: { name?: string; path_id?: string; path_alias?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const name = body.name?.trim() ?? "";
  // Empty path_id = omit wp_path_id on submit → 115 official default「云下载」.
  const pathId = body.path_id?.trim() ?? "";
  const pathAlias = body.path_alias?.trim() ?? "";
  if (!name) {
    return c.json({ error: "name_required" }, 400);
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const token = generateToken();
  const tokenHash = await sha256Hex(token);
  const tokenEnc = await encryptAesGcm(c.env.TOKEN_ENC_KEY, token);

  await c.env.DB.prepare(
    `INSERT INTO api_users (id, name, path_id, path_alias, enabled, token_hash, token_enc, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?7)`
  )
    .bind(id, name, pathId, pathAlias, tokenHash, tokenEnc, now)
    .run();

  const row = await c.env.DB.prepare(
    `SELECT id, name, path_id, path_alias, enabled, created_at, updated_at FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<UserRow>();
  if (!row) return c.json({ error: "create_failed" }, 500);
  // Plaintext token returned once at create (same as rotate); never in list.
  return c.json({ ...toPublic(row), token });
});

adminUsers.get("/admin/api/users", requireAdmin, async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, name, path_id, path_alias, enabled, created_at, updated_at
     FROM api_users ORDER BY created_at ASC`
  ).all<UserRow>();
  return c.json({ users: (results ?? []).map(toPublic) });
});

adminUsers.patch("/admin/api/users/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  let body: {
    name?: string;
    path_id?: string;
    path_alias?: string;
    enabled?: boolean;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const existing = await c.env.DB.prepare(
    `SELECT id, name, path_id, path_alias, enabled, created_at, updated_at FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<UserRow>();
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

  if (!name) {
    return c.json({ error: "name_required" }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await c.env.DB.prepare(
    `UPDATE api_users SET name = ?1, path_id = ?2, path_alias = ?3, enabled = ?4, updated_at = ?5 WHERE id = ?6`
  )
    .bind(name, pathId, pathAlias, enabled, now, id)
    .run();

  const row = await c.env.DB.prepare(
    `SELECT id, name, path_id, path_alias, enabled, created_at, updated_at FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<UserRow>();
  if (!row) return c.json({ error: "not_found" }, 404);
  return c.json(toPublic(row));
});

adminUsers.delete("/admin/api/users/:id", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    `SELECT id FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: "not_found" }, 404);

  await c.env.DB.prepare(`DELETE FROM api_users WHERE id = ?1`).bind(id).run();
  return c.json({ ok: true });
});

adminUsers.post("/admin/api/users/:id/token", requireAdmin, async (c) => {
  const id = c.req.param("id");
  const existing = await c.env.DB.prepare(
    `SELECT id FROM api_users WHERE id = ?1`
  )
    .bind(id)
    .first<{ id: string }>();
  if (!existing) return c.json({ error: "not_found" }, 404);

  const token = generateToken();
  const tokenHash = await sha256Hex(token);
  const tokenEnc = await encryptAesGcm(c.env.TOKEN_ENC_KEY, token);
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `UPDATE api_users SET token_hash = ?1, token_enc = ?2, updated_at = ?3 WHERE id = ?4`
  )
    .bind(tokenHash, tokenEnc, now, id)
    .run();

  return c.json({ token });
});

adminUsers.get("/admin/api/users/:id/token", requireAdmin, async (c) => {
  const id = c.req.param("id");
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

export default adminUsers;
