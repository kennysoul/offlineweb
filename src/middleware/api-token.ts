import { createMiddleware } from "hono/factory";
import type { Env } from "../env";
import { sha256Hex } from "../lib/crypto";

export type ApiUserRow = {
  id: string;
  name: string;
  path_id: string;
  enabled: number;
};

export type ApiVariables = {
  apiUser: ApiUserRow;
};

export const requireApiToken = createMiddleware<{
  Bindings: Env;
  Variables: ApiVariables;
}>(async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const token = match[1]!.trim();
  if (!token) {
    return c.json({ error: "unauthorized" }, 401);
  }

  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare(
    `SELECT id, name, path_id, enabled FROM api_users WHERE token_hash = ?1`
  )
    .bind(tokenHash)
    .first<ApiUserRow>();

  if (row && row.enabled === 1) {
    c.set("apiUser", row);
    await next();
    return;
  }

  const admin = await c.env.DB.prepare(
    `SELECT id, username, path_id FROM admins WHERE token_hash = ?1`
  )
    .bind(tokenHash)
    .first<{ id: string; username: string; path_id: string | null }>();

  if (!admin) {
    return c.json({ error: "unauthorized" }, 401);
  }

  c.set("apiUser", {
    id: admin.id,
    name: admin.username,
    path_id: admin.path_id ?? "",
    enabled: 1,
  });
  await next();
});
