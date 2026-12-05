import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import type { Env } from "../env";
import {
  USER_SESSION_COOKIE,
  getUserIdForSession,
} from "../lib/session";

export type WebUserRow = {
  id: string;
  name: string;
  path_id: string;
  path_alias: string;
  enabled: number;
  web_login_enabled: number;
  password_login_enabled: number;
  has_password: boolean;
  oidc_sub: string | null;
};

export type UserVariables = {
  userId: string;
  webUser: WebUserRow;
};

export const requireUser = createMiddleware<{
  Bindings: Env;
  Variables: UserVariables;
}>(async (c, next) => {
  const sessionId = getCookie(c, USER_SESSION_COOKIE);
  if (!sessionId) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const userId = await getUserIdForSession(c.env, sessionId);
  if (!userId) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const row = await c.env.DB.prepare(
    `SELECT id, name, path_id, path_alias, enabled, web_login_enabled,
            password_login_enabled, password_hash, oidc_sub
     FROM api_users WHERE id = ?1`
  )
    .bind(userId)
    .first<{
      id: string;
      name: string;
      path_id: string;
      path_alias: string;
      enabled: number;
      web_login_enabled: number;
      password_login_enabled: number;
      password_hash: string | null;
      oidc_sub: string | null;
    }>();

  if (
    !row ||
    row.enabled !== 1 ||
    row.web_login_enabled !== 1
  ) {
    return c.json({ error: "unauthorized" }, 401);
  }

  c.set("userId", row.id);
  c.set("webUser", {
    id: row.id,
    name: row.name,
    path_id: row.path_id,
    path_alias: row.path_alias ?? "",
    enabled: row.enabled,
    web_login_enabled: row.web_login_enabled,
    password_login_enabled: row.password_login_enabled ?? 1,
    has_password: Boolean(row.password_hash),
    oidc_sub: row.oidc_sub,
  });
  await next();
});
