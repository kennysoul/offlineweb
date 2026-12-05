import type { Env } from "../env";

export const ADMIN_SESSION_COOKIE = "admin_session";
export const USER_SESSION_COOKIE = "user_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export async function createAdminSession(
  env: Env,
  adminId: string
): Promise<string> {
  const id = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await env.DB.prepare(
    "INSERT INTO admin_sessions (id, admin_id, expires_at) VALUES (?1, ?2, ?3)"
  )
    .bind(id, adminId, expiresAt)
    .run();
  return id;
}

export async function getAdminIdForSession(
  env: Env,
  sessionId: string
): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    "SELECT admin_id FROM admin_sessions WHERE id = ?1 AND expires_at > ?2"
  )
    .bind(sessionId, now)
    .first<{ admin_id: string }>();
  return row?.admin_id ?? null;
}

export async function deleteAdminSession(
  env: Env,
  sessionId: string
): Promise<void> {
  await env.DB.prepare("DELETE FROM admin_sessions WHERE id = ?1")
    .bind(sessionId)
    .run();
}

export async function createUserSession(
  env: Env,
  userId: string
): Promise<string> {
  const id = crypto.randomUUID();
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await env.DB.prepare(
    "INSERT INTO user_sessions (id, user_id, expires_at) VALUES (?1, ?2, ?3)"
  )
    .bind(id, userId, expiresAt)
    .run();
  return id;
}

export async function getUserIdForSession(
  env: Env,
  sessionId: string
): Promise<string | null> {
  const now = Math.floor(Date.now() / 1000);
  const row = await env.DB.prepare(
    "SELECT user_id FROM user_sessions WHERE id = ?1 AND expires_at > ?2"
  )
    .bind(sessionId, now)
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

export async function deleteUserSession(
  env: Env,
  sessionId: string
): Promise<void> {
  await env.DB.prepare("DELETE FROM user_sessions WHERE id = ?1")
    .bind(sessionId)
    .run();
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "Lax" as const,
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  };
}
