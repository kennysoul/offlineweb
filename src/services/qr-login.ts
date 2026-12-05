import type { Env } from "../env";
import { save115Cookies } from "../lib/cookies-115";

export const DEFAULT_QR_APP_TYPE = "alipaymini";

export type QrToken = {
  uid: string;
  time: number;
  sign: string;
  appType: string;
  qrcodeUrl: string;
};

export type QrPollResult =
  | { status: number; done: false }
  | { status: 2; done: true; cookies: Record<string, string> }
  | { status: number; done: false; error: string };

export async function startQrLogin(
  appType: string = DEFAULT_QR_APP_TYPE
): Promise<QrToken> {
  const type = appType.trim() || DEFAULT_QR_APP_TYPE;
  const tokenUrl = `https://qrcodeapi.115.com/api/1.0/${type}/1.0/token/`;
  const res = await fetch(tokenUrl);
  if (!res.ok) {
    throw new Error(`qr_token_http_${res.status}`);
  }
  const body = (await res.json()) as {
    data?: { uid?: string; time?: number; sign?: string };
  };
  const uid = body.data?.uid;
  const time = body.data?.time;
  const sign = body.data?.sign;
  if (!uid || typeof time !== "number" || !sign) {
    throw new Error("qr_token_invalid");
  }
  return {
    uid,
    time,
    sign,
    appType: type,
    qrcodeUrl: `https://qrcodeapi.115.com/api/1.0/web/1.0/qrcode?uid=${encodeURIComponent(uid)}`,
  };
}

export async function pollQrStatus(token: {
  uid: string;
  time: number;
  sign: string;
}): Promise<number> {
  const params = new URLSearchParams({
    uid: token.uid,
    time: String(token.time),
    sign: token.sign,
  });
  const res = await fetch(
    `https://qrcodeapi.115.com/get/status/?${params.toString()}`
  );
  if (!res.ok) {
    throw new Error(`qr_status_http_${res.status}`);
  }
  const body = (await res.json()) as { data?: { status?: number } };
  const status = body.data?.status;
  if (typeof status !== "number") {
    throw new Error("qr_status_invalid");
  }
  return status;
}

export async function exchangeQrCookie(
  accountUid: string,
  appType: string
): Promise<Record<string, string>> {
  const type = appType.trim() || DEFAULT_QR_APP_TYPE;
  const form = new FormData();
  form.append("app", type);
  form.append("account", accountUid);
  const res = await fetch(
    `https://passportapi.115.com/app/1.0/${type}/1.0/login/qrcode/`,
    { method: "POST", body: form }
  );
  if (!res.ok) {
    throw new Error(`qr_login_http_${res.status}`);
  }
  const body = (await res.json()) as {
    state?: boolean;
    data?: { cookie?: Record<string, string> };
    errno?: number;
    error?: string;
  };
  if (!body.state || !body.data?.cookie) {
    throw new Error(
      body.error
        ? `qr_login_failed:${body.error}`
        : `qr_login_failed:errno_${body.errno ?? "?"}`
    );
  }
  const cookie = body.data.cookie;
  const out: Record<string, string> = {};
  for (const key of ["UID", "CID", "SEID", "KID"]) {
    if (typeof cookie[key] === "string" && cookie[key]) {
      out[key] = cookie[key];
    }
  }
  if (!out.UID || !out.CID || !out.SEID) {
    throw new Error("qr_login_incomplete_cookie");
  }
  return out;
}

/** Poll QR; on status 2 exchange cookie and persist encrypted. */
export async function pollAndMaybeSave(
  env: Env,
  token: {
    uid: string;
    time: number;
    sign: string;
    appType: string;
  }
): Promise<{
  status: number;
  done: boolean;
  message?: string;
}> {
  const status = await pollQrStatus(token);
  if (status === 2) {
    const cookies = await exchangeQrCookie(token.uid, token.appType);
    await save115Cookies(env, cookies);
    return { status, done: true };
  }
  if (status === -1) {
    return { status, done: false, message: "qr_expired" };
  }
  if (status === -2) {
    return { status, done: false, message: "qr_canceled" };
  }
  return { status, done: false };
}
