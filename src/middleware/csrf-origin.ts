import type { MiddlewareHandler } from "hono";
import type { Env } from "../env";

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Reject mutating /admin/api/* requests whose Origin does not match ORIGIN.
 * Missing Origin is allowed (non-browser / tests); browsers forging CSRF send Origin.
 */
export const csrfOrigin: MiddlewareHandler<{ Bindings: Env }> = async (c, next) => {
  if (SAFE.has(c.req.method.toUpperCase())) {
    return next();
  }
  const expected = c.env.ORIGIN?.replace(/\/+$/, "");
  if (!expected) {
    return next();
  }
  const origin = c.req.header("Origin");
  if (origin && origin.replace(/\/+$/, "") !== expected) {
    return c.json({ error: "csrf_origin_mismatch" }, 403);
  }
  return next();
};
