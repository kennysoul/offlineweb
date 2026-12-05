import type { Env } from "../env";
import { decryptAesGcm, encryptAesGcm } from "./crypto";
import { deleteSetting, getSetting, setSetting } from "./settings";

export const UA_115 = "Mozilla/5.0 115Browser/35.6.0.3";
export const COOKIE_115_SETTING_KEY = "cookie_115_enc";

const REQUIRED = ["UID", "CID", "SEID"] as const;

export function parseCookieText(text: string): Record<string, string> {
  const trimmed = text.trim();
  if (!trimmed) return {};

  try {
    const jsonObj = JSON.parse(trimmed) as unknown;
    if (Array.isArray(jsonObj)) {
      const result: Record<string, string> = {};
      for (const item of jsonObj) {
        if (
          item &&
          typeof item === "object" &&
          typeof (item as { name?: unknown }).name === "string" &&
          typeof (item as { value?: unknown }).value === "string"
        ) {
          const name = (item as { name: string }).name.trim();
          const value = (item as { value: string }).value.trim();
          if (name && value) result[name] = value;
        }
      }
      return result;
    }
    if (jsonObj && typeof jsonObj === "object") {
      const obj = jsonObj as Record<string, unknown>;
      if (typeof obj.name === "string" && typeof obj.value === "string") {
        return { [obj.name]: obj.value };
      }
      const result: Record<string, string> = {};
      for (const [key, value] of Object.entries(obj)) {
        if (typeof value === "string" && value.length > 0) {
          result[key] = value;
        }
      }
      return result;
    }
  } catch {
    // not JSON — fall through
  }

  // Incomplete JSON fragments: "name":"...","value":"..."
  const fragment: Record<string, string> = {};
  const nameValuePattern =
    /"name"\s*:\s*"([^"]+)"[^}]*"value"\s*:\s*"([^"]+)"/g;
  let match: RegExpExecArray | null;
  while ((match = nameValuePattern.exec(trimmed)) !== null) {
    if (match[1] && match[2]) fragment[match[1]] = match[2];
  }
  if (Object.keys(fragment).length > 0) return fragment;

  // HTTP header dump with Cookie: line
  if (trimmed.includes("\n") && /cookie\s*:/i.test(trimmed)) {
    for (const line of trimmed.split(/\r?\n/)) {
      const t = line.trim();
      if (/^cookie\s*:/i.test(t)) {
        const cookieStr = t.slice(t.indexOf(":") + 1).trim();
        return parsePairs(cookieStr);
      }
    }
  }

  // Bare "Cookie: ..." single line
  if (/^cookie\s*:/i.test(trimmed)) {
    return parsePairs(trimmed.slice(trimmed.indexOf(":") + 1).trim());
  }

  return parsePairs(trimmed);
}

function parsePairs(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const part of text.split(/[;；,，]/)) {
    const pair = part.trim();
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (name && value) result[name] = value;
  }
  return result;
}

export function cookieLookup(
  cookies: Record<string, string>,
  name: string
): string | undefined {
  if (cookies[name] !== undefined) return cookies[name];
  const upper = name.toUpperCase();
  for (const [k, v] of Object.entries(cookies)) {
    if (k.toUpperCase() === upper) return v;
  }
  return undefined;
}

export function hasRequired115Cookies(
  cookies: Record<string, string>
): boolean {
  return REQUIRED.every((k) => {
    const v = cookieLookup(cookies, k);
    return typeof v === "string" && v.length > 0;
  });
}

export function cookieHeaderFromMap(
  cookies: Record<string, string>
): string {
  const order = ["UID", "CID", "SEID", "KID"];
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const key of order) {
    const value = cookieLookup(cookies, key);
    if (value) {
      parts.push(`${key}=${value}`);
      seen.add(key.toUpperCase());
    }
  }
  for (const [k, v] of Object.entries(cookies)) {
    if (!seen.has(k.toUpperCase()) && v) {
      parts.push(`${k}=${v}`);
    }
  }
  return parts.join("; ");
}

/** Numeric uid from UID cookie value (segment before `_`). */
export function uidFromCookies(
  cookies: Record<string, string>
): string | null {
  const uidRaw = cookieLookup(cookies, "UID");
  if (!uidRaw) return null;
  const uid = uidRaw.includes("_") ? uidRaw.split("_")[0] : uidRaw;
  return uid || null;
}

export async function save115Cookies(
  env: Env,
  cookies: Record<string, string>
): Promise<void> {
  if (!hasRequired115Cookies(cookies)) {
    throw new Error("missing_required_cookies");
  }
  const payload = JSON.stringify(cookies);
  const enc = await encryptAesGcm(env.TOKEN_ENC_KEY, payload);
  await setSetting(env.DB, COOKIE_115_SETTING_KEY, enc);
}

export async function load115Cookies(
  env: Env
): Promise<Record<string, string> | null> {
  const enc = await getSetting(env.DB, COOKIE_115_SETTING_KEY);
  if (!enc) return null;
  try {
    const plain = await decryptAesGcm(env.TOKEN_ENC_KEY, enc);
    const parsed = JSON.parse(plain) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v === "string") out[k] = v;
    }
    return hasRequired115Cookies(out) ? out : null;
  } catch {
    return null;
  }
}

export async function clear115Cookies(env: Env): Promise<void> {
  await deleteSetting(env.DB, COOKIE_115_SETTING_KEY);
}
