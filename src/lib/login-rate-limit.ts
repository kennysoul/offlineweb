import type { Env } from "../env";

export const LOGIN_IP_LIMIT = 20;
export const LOGIN_ACCOUNT_LIMIT = 10;
export const LOGIN_RATE_WINDOW_SEC = 60;

/** Minimal Hono context surface (avoids Variables variance issues). */
type RateLimitCtx = {
  env: Env;
  req: { header: (name: string) => string | undefined };
  header: (name: string, value: string) => void;
  json: (body: unknown, status?: number) => Response;
};

type RateResult = { ok: true } | { ok: false; retryAfter: number };

function windowStart(nowSec: number, periodSec: number): number {
  return Math.floor(nowSec / periodSec) * periodSec;
}

/** Best-effort client IP for Workers / reverse proxies. */
export function clientIp(c: RateLimitCtx): string {
  const cf = c.req.header("cf-connecting-ip")?.trim();
  if (cf) return cf;
  const xff = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "unknown";
}

async function hashUsernameKey(username: string): Promise<string> {
  const normalized = username.trim().toLowerCase();
  const data = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < 8; i++) {
    hex += bytes[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/**
 * Increment a fixed window bucket. Slight races may overshoot the limit;
 * acceptable for anti-bruteforce.
 */
export async function hitRateBucket(
  db: D1Database,
  bucketKey: string,
  limit: number,
  periodSec: number = LOGIN_RATE_WINDOW_SEC,
  nowSec: number = Math.floor(Date.now() / 1000)
): Promise<RateResult> {
  const start = windowStart(nowSec, periodSec);
  const row = await db
    .prepare(
      "SELECT window_start, count FROM login_rate_limits WHERE bucket_key = ?1"
    )
    .bind(bucketKey)
    .first<{ window_start: number; count: number }>();

  let count: number;
  if (!row || row.window_start !== start) {
    count = 1;
    await db
      .prepare(
        `INSERT INTO login_rate_limits (bucket_key, window_start, count)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(bucket_key) DO UPDATE SET
           window_start = excluded.window_start,
           count = excluded.count`
      )
      .bind(bucketKey, start, count)
      .run();
  } else {
    count = row.count + 1;
    await db
      .prepare(
        "UPDATE login_rate_limits SET count = ?1 WHERE bucket_key = ?2 AND window_start = ?3"
      )
      .bind(count, bucketKey, start)
      .run();
  }

  if (count > limit) {
    const retryAfter = Math.max(1, start + periodSec - nowSec);
    return { ok: false, retryAfter };
  }
  return { ok: true };
}

/**
 * Enforce IP (+ optional account) login rate limits.
 * Counts every attempt (success or failure) when callers invoke before auth.
 */
export async function enforceLoginRateLimit(
  c: RateLimitCtx,
  opts: { username?: string; ipOnly?: boolean } = {}
): Promise<Response | null> {
  const ip = clientIp(c);
  const ipHit = await hitRateBucket(
    c.env.DB,
    `ip:${ip}`,
    LOGIN_IP_LIMIT
  );
  if (!ipHit.ok) {
    c.header("Retry-After", String(ipHit.retryAfter));
    return c.json({ error: "rate_limited" }, 429);
  }

  if (opts.ipOnly) return null;

  const username = opts.username?.trim();
  if (!username) return null;

  const userKey = await hashUsernameKey(username);
  const userHit = await hitRateBucket(
    c.env.DB,
    `user:${userKey}`,
    LOGIN_ACCOUNT_LIMIT
  );
  if (!userHit.ok) {
    c.header("Retry-After", String(userHit.retryAfter));
    return c.json({ error: "rate_limited" }, 429);
  }
  return null;
}
