export type SystemState = {
  state: "NEEDS_SETUP" | "ACTIVE";
  passwordLoginEnabled: boolean;
  passkeyConfigured: boolean;
  oidcConfigured: boolean;
  oidcClientConfigured: boolean;
};

export type ApiError = { error?: string; message?: string; [k: string]: unknown };

export class HttpError extends Error {
  status: number;
  body: ApiError;
  constructor(status: number, body: ApiError) {
    super(body.error || body.message || `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

export async function api<T = unknown>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });
  const text = await res.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { error: text };
    }
  }
  if (!res.ok) {
    throw new HttpError(res.status, (body as ApiError) || { error: "request_failed" });
  }
  return body as T;
}

export function errMsg(e: unknown): string {
  if (e instanceof HttpError) {
    const code = e.body.error || e.body.message || e.message;
    if (code === "cookie_invalid") {
      return "115 Cookie 无效或已过期，请到 Cookie 页重新保存/扫码后再试";
    }
    if (code === "cookie_not_configured") {
      return "尚未配置 115 Cookie，请先到 Cookie 页保存";
    }
    if (code === "current_password_incorrect") {
      return "当前密码不正确";
    }
    if (code === "password_too_short") {
      return "密码至少 8 位";
    }
    if (code === "password_complexity") {
      return "密码须同时包含大小写字母、数字和特殊字符";
    }
    if (code === "current_and_new_password_required") {
      return "请填写当前密码和新密码";
    }
    if (code === "password_required_for_web_login") {
      return "允许 Web 登录时必须设置密码";
    }
    if (code === "password_required") {
      return "请填写密码";
    }
    const verify =
      typeof e.body.verify_url === "string" && e.body.verify_url
        ? ` verify_url=${e.body.verify_url}`
        : "";
    const errno =
      typeof e.body.errno === "number" ? ` (errno ${e.body.errno})` : "";
    return `${e.message}${errno}${verify}`;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}
