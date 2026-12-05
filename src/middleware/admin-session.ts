import { createMiddleware } from "hono/factory";
import { getCookie } from "hono/cookie";
import type { Env } from "../env";
import {
  ADMIN_SESSION_COOKIE,
  getAdminIdForSession,
} from "../lib/session";

export type AdminVariables = {
  adminId: string;
};

export const requireAdmin = createMiddleware<{
  Bindings: Env;
  Variables: AdminVariables;
}>(async (c, next) => {
  const sessionId = getCookie(c, ADMIN_SESSION_COOKIE);
  if (!sessionId) {
    return c.json({ error: "unauthorized" }, 401);
  }
  const adminId = await getAdminIdForSession(c.env, sessionId);
  if (!adminId) {
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("adminId", adminId);
  await next();
});
