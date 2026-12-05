import type { Env } from "../env";
import {
  UA_115,
  cookieHeaderFromMap,
  load115Cookies,
  uidFromCookies,
} from "../lib/cookies-115";

const SPACE_URL = "https://115.com/?ct=offline&ac=space";
const LIXIAN_BASE = "https://115.com/web/lixian/?ct=lixian&ac=";

export type AddResult = {
  ok: boolean;
  errno?: number;
  verify_url?: string;
  message?: string;
};

/** Mirrors 115 plus: uid from UID cookie + sign from offline space. */
export type Auth115 = {
  cookieHeader: string;
  uid: string;
  sign: string;
};

export type TaskListResult = {
  ok: boolean;
  tasks?: unknown[];
  total?: number;
  message?: string;
};

export type SimpleResult = {
  ok: boolean;
  message?: string;
};

/** Cookie + UA for all 115 calls (Workers have no browser credentials). */
function cookieHeaders(cookieHeader: string): HeadersInit {
  return {
    Cookie: cookieHeader,
    "User-Agent": UA_115,
  };
}

type SpacePayload = {
  state?: unknown;
  sign?: unknown;
};

/**
 * GET offline space — shared by verify (state) and get115Sign (sign).
 * Do not gate on Content-Type: Workers often see charset/odd types;
 * 115 plus verifies with response.json() after response.ok.
 */
async function fetchOfflineSpace(
  cookieHeader: string
): Promise<{ ok: false } | { ok: true; data: SpacePayload }> {
  const url = `${SPACE_URL}&_=${Date.now()}`;
  const res = await fetch(url, {
    method: "GET",
    headers: cookieHeaders(cookieHeader),
  });
  if (!res.ok) return { ok: false };
  try {
    const data = (await res.json()) as SpacePayload;
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

function coerceSign(sign: unknown): string {
  if (typeof sign === "string" && sign) return sign;
  if (typeof sign === "number" && Number.isFinite(sign)) return String(sign);
  return "";
}

/** 115 plus `get115Sign`: return sign string (may be empty). */
async function get115Sign(cookieHeader: string): Promise<string> {
  const space = await fetchOfflineSpace(cookieHeader);
  if (!space.ok) return "";
  return coerceSign(space.data.sign);
}

export type AuthResolve =
  | { ok: true; auth: Auth115 }
  | { ok: false; message: "cookie_not_configured" | "cookie_invalid" };

/**
 * Ready for add_task_url (115 plus addOfflineDownload):
 * need uid + non-empty sign.
 */
export async function resolve115Auth(env: Env): Promise<AuthResolve> {
  const cookies = await load115Cookies(env);
  if (!cookies) return { ok: false, message: "cookie_not_configured" };
  const uid = uidFromCookies(cookies);
  if (!uid) return { ok: false, message: "cookie_invalid" };
  const cookieHeader = cookieHeaderFromMap(cookies);
  const sign = await get115Sign(cookieHeader);
  if (!sign) return { ok: false, message: "cookie_invalid" };
  return { ok: true, auth: { cookieHeader, uid, sign } };
}

export async function get115Auth(env: Env): Promise<Auth115 | null> {
  const resolved = await resolve115Auth(env);
  return resolved.ok ? resolved.auth : null;
}

function isCaptchaErrno(errno: unknown): boolean {
  return errno === 911 || errno === 990;
}

function captchaVerifyUrl(data: Record<string, unknown>): string {
  const fromApi =
    (typeof data.verify_url === "string" && data.verify_url) ||
    (typeof data.url === "string" && data.url) ||
    "";
  if (fromApi) return fromApi;
  const ts = Date.now();
  const rid = Math.floor(Math.random() * 10000);
  return `https://captchaapi.115.com/?ac=security_code&type=web&cb=Close${rid}_${ts}&client=pc`;
}

/**
 * Path rules from 115 plus `addOfflineDownload`:
 * - default: omit wp_path_id → 云下载
 * - savepath starts with / → wp_path_id=0 + savepath
 * - else treat as CID → wp_path_id only
 * Admin may also pass wp_path_id (CID) directly.
 */
function buildPathParams(opts: {
  wp_path_id?: string;
  savepath?: string;
}): Record<string, string> {
  const out: Record<string, string> = {};
  if (opts.wp_path_id !== undefined && opts.wp_path_id !== "") {
    out.wp_path_id = opts.wp_path_id;
    if (opts.savepath?.trim()) out.savepath = opts.savepath.trim();
    return out;
  }
  if (opts.savepath && opts.savepath.trim()) {
    const pathValue = opts.savepath.trim();
    if (pathValue.startsWith("/")) {
      out.wp_path_id = "0";
      out.savepath = pathValue;
    } else {
      out.wp_path_id = pathValue;
    }
  }
  return out;
}

/**
 * Same request shape as 115 plus `addOfflineDownload`:
 * POST add_task_url with url + uid + sign (+ optional path),
 * headers Content-Type / Cache-Control / Pragma (+ Cookie/UA for Workers).
 */
export async function addTaskUrl(
  env: Env,
  opts: { url: string; wp_path_id?: string; savepath?: string }
): Promise<AddResult> {
  const resolved = await resolve115Auth(env);
  if (!resolved.ok) {
    return { ok: false, message: resolved.message };
  }
  const { auth } = resolved;

  const params: Record<string, string> = {
    url: opts.url,
    uid: auth.uid,
    sign: auth.sign,
    ...buildPathParams(opts),
  };

  const res = await fetch(`${LIXIAN_BASE}add_task_url`, {
    method: "POST",
    headers: {
      ...cookieHeaders(auth.cookieHeader),
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
    body: new URLSearchParams(params),
  });

  if (!res.ok) {
    return {
      ok: false,
      errno: res.status,
      message: `http_${res.status}`,
    };
  }

  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, message: "invalid_json_response" };
  }

  if (
    isCaptchaErrno(data.errno) ||
    (typeof data.error_msg === "string" &&
      (data.error_msg.includes("验证") || data.error_msg.includes("验证码")))
  ) {
    return {
      ok: false,
      errno: typeof data.errno === "number" ? data.errno : 911,
      verify_url: captchaVerifyUrl(data),
      message: "captcha_required",
    };
  }

  // errno 99 = login expired (115 plus sendMagnetLink)
  if (data.errno === 99) {
    return { ok: false, message: "cookie_invalid", errno: 99 };
  }

  if (
    data.state === true ||
    data.state === 1 ||
    data.status === 2 ||
    (data.data &&
      typeof data.data === "object" &&
      data.data !== null &&
      "info_hash" in (data.data as object))
  ) {
    return { ok: true };
  }

  const message =
    (typeof data.error_msg === "string" && data.error_msg) ||
    (typeof data.error === "string" && data.error) ||
    (typeof data.errormsg === "string" && data.errormsg) ||
    (typeof data.errno === "number" ? `errno: ${data.errno}` : "add_task_failed");

  return {
    ok: false,
    errno: typeof data.errno === "number" ? data.errno : undefined,
    message,
  };
}

export async function listTasks(
  env: Env,
  opts: { page?: number; limit?: number; status?: number } = {}
): Promise<TaskListResult> {
  const resolved = await resolve115Auth(env);
  if (!resolved.ok) return { ok: false, message: resolved.message };
  const { auth } = resolved;

  const page = opts.page ?? 1;
  const limit = opts.limit ?? 50;
  // 115 task_lists filter: 0=all 1=wait 2=downloading 3=finished 4=failed
  // (distinct from each task's own status field: 1=downloading 2=finished -1/0=failed)
  let status = opts.status ?? 0;
  if (status === -1) status = 4;

  const res = await fetch(`${LIXIAN_BASE}task_lists`, {
    method: "POST",
    headers: {
      ...cookieHeaders(auth.cookieHeader),
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
    body: new URLSearchParams({
      uid: auth.uid,
      sign: auth.sign,
      page: String(page),
      offset: String((page - 1) * limit),
      limit: String(limit),
      size: String(limit),
      status: String(status),
    }),
  });

  if (!res.ok) return { ok: false, message: `http_${res.status}` };

  let data: Record<string, unknown>;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    return { ok: false, message: "invalid_json_response" };
  }

  if (data.state === true || data.state === 1) {
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const total =
      typeof data.total === "number"
        ? data.total
        : typeof data.count === "number"
          ? data.count
          : tasks.length;
    return { ok: true, tasks, total };
  }
  if (Array.isArray(data.data)) {
    return {
      ok: true,
      tasks: data.data,
      total:
        typeof data.total === "number" ? data.total : data.data.length,
    };
  }
  if (Array.isArray(data.tasks) && data.tasks.length === 0) {
    return { ok: true, tasks: [], total: 0 };
  }
  return {
    ok: false,
    message:
      (typeof data.error_msg === "string" && data.error_msg) ||
      "list_failed",
  };
}

async function hashAction(
  env: Env,
  ac: "task_del" | "task_retry",
  hash: string
): Promise<SimpleResult> {
  const resolved = await resolve115Auth(env);
  if (!resolved.ok) return { ok: false, message: resolved.message };
  if (!hash) return { ok: false, message: "hash_required" };
  const { auth } = resolved;

  const res = await fetch(`${LIXIAN_BASE}${ac}`, {
    method: "POST",
    headers: {
      ...cookieHeaders(auth.cookieHeader),
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
    body: new URLSearchParams({
      hash,
      uid: auth.uid,
      sign: auth.sign,
    }),
  });
  if (!res.ok) return { ok: false, message: `http_${res.status}` };
  try {
    const data = (await res.json()) as Record<string, unknown>;
    if (data.state === true || data.state === 1 || data.errno === 0) {
      return { ok: true };
    }
    return {
      ok: false,
      message:
        (typeof data.error_msg === "string" && data.error_msg) ||
        `${ac}_failed`,
    };
  } catch {
    return { ok: false, message: "invalid_json_response" };
  }
}

export async function deleteTask(
  env: Env,
  hash: string
): Promise<SimpleResult> {
  return hashAction(env, "task_del", hash);
}

export async function retryTask(
  env: Env,
  hash: string
): Promise<SimpleResult> {
  return hashAction(env, "task_retry", hash);
}

/** flag: 0 = clear finished, 2 = clear failed */
export async function clearTasks(
  env: Env,
  flag = 0
): Promise<SimpleResult> {
  const resolved = await resolve115Auth(env);
  if (!resolved.ok) return { ok: false, message: resolved.message };
  const { auth } = resolved;

  const res = await fetch(`${LIXIAN_BASE}task_clear`, {
    method: "POST",
    headers: {
      ...cookieHeaders(auth.cookieHeader),
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
      Pragma: "no-cache",
    },
    body: new URLSearchParams({
      flag: String(flag),
      uid: auth.uid,
      sign: auth.sign,
    }),
  });
  if (!res.ok) return { ok: false, message: `http_${res.status}` };
  try {
    const data = (await res.json()) as Record<string, unknown>;
    if (data.state === true || data.state === 1 || data.errno === 0) {
      return { ok: true };
    }
    return {
      ok: false,
      message:
        (typeof data.error_msg === "string" && data.error_msg) ||
        "clear_failed",
    };
  } catch {
    return { ok: false, message: "invalid_json_response" };
  }
}

/**
 * 115 plus `verifyCookieValidity` (edit.js):
 * GET ac=space → valid when state is true/1 (does not require sign).
 */
export async function verify115Cookies(
  env: Env
): Promise<{ ok: boolean; message?: string }> {
  const cookies = await load115Cookies(env);
  if (!cookies) return { ok: false, message: "cookie_not_configured" };
  const cookieHeader = cookieHeaderFromMap(cookies);
  const space = await fetchOfflineSpace(cookieHeader);
  if (!space.ok) {
    return { ok: false, message: "cookie_invalid" };
  }
  if (space.data.state === true || space.data.state === 1) {
    return { ok: true };
  }
  return { ok: false, message: "cookie_invalid" };
}
