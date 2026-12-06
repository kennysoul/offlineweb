export type SystemState = {
  state: "NEEDS_SETUP" | "ACTIVE";
  passwordLoginEnabled: boolean;
  passkeyConfigured: boolean;
  oidcConfigured: boolean;
  oidcClientConfigured: boolean;
};

export type ApiError = { error?: string; message?: string; [k: string]: unknown };

export type CookieNavStatus = "ok" | "bad" | "unknown";

/** Map backend cookie probe / task errors to nav color (upstream stays neutral). */
export function cookieNavFromError(e: unknown): CookieNavStatus {
  if (e instanceof HttpError) {
    const code = e.body.error;
    if (code === "cookie_not_configured" || code === "cookie_invalid") {
      return "bad";
    }
    if (code === "upstream_unavailable") {
      return "unknown";
    }
    const status = e.body.status;
    if (status === "missing" || status === "invalid") return "bad";
    if (status === "upstream") return "unknown";
  }
  return "unknown";
}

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
      return "网盘 Cookie 无效或已过期，请到 Cookie 页重新保存/扫码后再试";
    }
    if (code === "cookie_not_configured") {
      return "尚未配置网盘 Cookie，请先到 Cookie 页保存";
    }
    if (code === "upstream_unavailable") {
      return "网盘暂时不可达，请稍后重试（不一定是 Cookie 过期）";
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
    if (code === "password_requires_web_login") {
      return "未开通 Web 登录时不能设置密码";
    }
    if (code === "web_login_required_for_password") {
      return "请先开通 Web 登录再设置密码";
    }
    if (code === "cannot_delete_admin" || code === "cannot_disable_admin") {
      return "不能删除或停用管理员";
    }
    if (code === "password_required") {
      return "请填写密码";
    }
    if (code === "password_login_disabled") {
      return "密码登录已关闭";
    }
    if (code === "rate_limited") {
      return "尝试过于频繁，请约 1 分钟后再试";
    }
    if (code === "cannot_remove_last_login_method") {
      return "不能移除最后一种登录方式";
    }
    if (code === "invalid_savepath") {
      return "子目录无效：请用相对路径（如 My Folder），不要用 / 开头或 ..";
    }
    if (code === "savepath_requires_path_id") {
      return "账号未绑定 CID，无法指定子目录";
    }
    if (code === "discovery_failed") {
      return "无法拉取 OIDC Discovery（检查 Issuer 是否可访问）";
    }
    if (code === "discovery_invalid") {
      return "OIDC Discovery 返回无效，缺少 authorization/token 端点";
    }
    if (code === "incomplete_oidc_config" || code === "issuer_client_redirect_required") {
      return "请填写完整的 Issuer、Client ID、Redirect URI（首次还需 Client Secret）";
    }
    if (code === "oidc_not_bound") {
      return "尚未绑定 OIDC";
    }
    if (code === "oidc_not_configured") {
      return "OIDC 尚未配置";
    }
    if (code === "oidc_client_not_configured") {
      return "请先保存全局 OIDC 客户端配置";
    }
    if (code === "forbidden") {
      return "无权限";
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
