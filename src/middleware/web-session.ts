import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import type { Env } from "../env";
import {
  ADMIN_SESSION_COOKIE,
  USER_SESSION_COOKIE,
  getAdminIdForSession,
  getUserIdForSession,
} from "../lib/session";

export type WebSession =
  | { role: "admin"; adminId: string }
  | {
      role: "user";
      userId: string;
      pathId: string;
      name: string;
    };

export type WebSessionVariables = {
  webSession: WebSession;
};

/** Admin or web-enabled API user session (for shared task APIs). */
export const requireWebSession = createMiddleware<{
  Bindings: Env;
  Variables: WebSessionVariables;
}>(async (c, next) => {
  const adminSession = getCookie(c, ADMIN_SESSION_COOKIE);
  if (adminSession) {
    const adminId = await getAdminIdForSession(c.env, adminSession);
    if (adminId) {
      c.set("webSession", { role: "admin", adminId });
      await next();
      return;
    }
  }

  const userSession = getCookie(c, USER_SESSION_COOKIE);
  if (userSession) {
    const userId = await getUserIdForSession(c.env, userSession);
    if (userId) {
      const row = await c.env.DB.prepare(
        `SELECT id, name, path_id, enabled, web_login_enabled
         FROM api_users WHERE id = ?1`
      )
        .bind(userId)
        .first<{
          id: string;
          name: string;
          path_id: string;
          enabled: number;
          web_login_enabled: number;
        }>();
      if (row && row.enabled === 1 && row.web_login_enabled === 1) {
        c.set("webSession", {
          role: "user",
          userId: row.id,
          pathId: row.path_id ?? "",
          name: row.name,
        });
        await next();
        return;
      }
    }
  }

  return c.json({ error: "unauthorized" }, 401);
});
