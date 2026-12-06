import { Hono } from "hono";
import type { Env } from "../env";
import { hashPassword } from "../lib/crypto";
import { enforceLoginRateLimit } from "../lib/login-rate-limit";
import { validatePassword } from "../lib/password";
import { getSystemState } from "../lib/system-state";

const setup = new Hono<{ Bindings: Env }>();

setup.post("/api/setup", async (c) => {
  const limited = await enforceLoginRateLimit(c, { ipOnly: true });
  if (limited) return limited;

  const state = await getSystemState(c.env.DB);
  if (state.state !== "NEEDS_SETUP") {
    return c.json({ error: "already_setup" }, 400);
  }

  let body: { username?: string; password?: string };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }

  const username = body.username?.trim() ?? "";
  const password = body.password ?? "";
  if (!username || !password) {
    return c.json({ error: "username_and_password_required" }, 400);
  }

  const strength = validatePassword(password);
  if (!strength.ok) {
    return c.json({ error: strength.error }, 400);
  }

  const { hashB64, saltB64 } = await hashPassword(password);
  const id = crypto.randomUUID();
  await c.env.DB.prepare(
    "INSERT INTO admins (id, username, password_hash, password_salt) VALUES (?1, ?2, ?3, ?4)"
  )
    .bind(id, username, hashB64, saltB64)
    .run();

  return c.json({ ok: true });
});

export default setup;
