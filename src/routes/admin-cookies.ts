import { Hono } from "hono";
import type { Env } from "../env";
import {
  clear115Cookies,
  cookieHeaderFromMap,
  hasRequired115Cookies,
  load115Cookies,
  parseCookieText,
  save115Cookies,
} from "../lib/cookies-115";
import {
  requireAdmin,
  type AdminVariables,
} from "../middleware/admin-session";
import { verify115Cookies } from "../services/lixian";
import {
  DEFAULT_QR_APP_TYPE,
  pollAndMaybeSave,
  startQrLogin,
} from "../services/qr-login";

const adminCookies = new Hono<{ Bindings: Env; Variables: AdminVariables }>();

/** Full cookie text for admin UI (session required). */
adminCookies.get("/admin/api/cookies", requireAdmin, async (c) => {
  const cookies = await load115Cookies(c.env);
  if (!cookies) {
    return c.json({ configured: false, text: "" });
  }
  return c.json({
    configured: true,
    text: cookieHeaderFromMap(cookies),
  });
});

adminCookies.put("/admin/api/cookies", requireAdmin, async (c) => {
  let body: { text?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const text = body.text ?? "";
  if (!text.trim()) {
    return c.json({ error: "text_required" }, 400);
  }
  const cookies = parseCookieText(text);
  if (!hasRequired115Cookies(cookies)) {
    return c.json({ error: "missing_required_cookies" }, 400);
  }
  try {
    await save115Cookies(c.env, cookies);
  } catch {
    return c.json({ error: "save_failed" }, 500);
  }
  return c.json({ ok: true });
});

adminCookies.delete("/admin/api/cookies", requireAdmin, async (c) => {
  await clear115Cookies(c.env);
  return c.json({ ok: true });
});

adminCookies.post("/admin/api/cookies/verify", requireAdmin, async (c) => {
  const result = await verify115Cookies(c.env);
  if (!result.ok) {
    const status =
      result.message === "cookie_not_configured"
        ? 503
        : result.message === "upstream_unavailable"
          ? 502
          : 400;
    return c.json(
      {
        ok: false,
        error: result.message ?? "cookie_invalid",
        status: result.status,
      },
      status
    );
  }
  return c.json({ ok: true, status: "ok" as const });
});

adminCookies.post("/admin/api/cookies/qr/start", requireAdmin, async (c) => {
  let appType = DEFAULT_QR_APP_TYPE;
  try {
    const body = (await c.req.json()) as { appType?: string };
    if (body.appType?.trim()) appType = body.appType.trim();
  } catch {
    // empty body → default appType
  }
  try {
    const token = await startQrLogin(appType);
    return c.json({
      ok: true,
      uid: token.uid,
      time: token.time,
      sign: token.sign,
      appType: token.appType,
      qrcodeUrl: token.qrcodeUrl,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "qr_start_failed";
    return c.json({ error: message }, 502);
  }
});

adminCookies.post("/admin/api/cookies/qr/poll", requireAdmin, async (c) => {
  let body: {
    uid?: string;
    time?: number;
    sign?: string;
    appType?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const uid = body.uid?.trim() ?? "";
  const sign = body.sign?.trim() ?? "";
  const time = body.time;
  const appType = body.appType?.trim() || DEFAULT_QR_APP_TYPE;
  if (!uid || !sign || typeof time !== "number") {
    return c.json({ error: "uid_time_sign_required" }, 400);
  }
  try {
    const result = await pollAndMaybeSave(c.env, {
      uid,
      time,
      sign,
      appType,
    });
    return c.json({
      ok: true,
      status: result.status,
      done: result.done,
      message: result.message,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "qr_poll_failed";
    return c.json({ error: message }, 502);
  }
});

export default adminCookies;
