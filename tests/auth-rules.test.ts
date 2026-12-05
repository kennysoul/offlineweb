import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { setSetting } from "../src/lib/settings";
import { ensureSchema, testEnv, parseSetCookie } from "./helpers";

declare module "cloudflare:test" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}

async function setupAdmin(
  e: Env,
  username = "admin",
  password = "correct-password-123"
) {
  return app.request(
    "/api/setup",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    },
    e
  );
}

async function loginPassword(e: Env, username: string, password: string) {
  return app.request(
    "/admin/api/login/password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    },
    e
  );
}

describe("auth rules: setup, password login, session", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  it("GET /api/system/state is NEEDS_SETUP before any admin exists", async () => {
    const e = testEnv();
    const res = await app.request("/api/system/state", {}, e);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      state: string;
      passwordLoginEnabled: boolean;
      passkeyConfigured: boolean;
      pauthConfigured: boolean;
    };
    expect(body.state).toBe("NEEDS_SETUP");
    expect(body.passwordLoginEnabled).toBe(true);
    expect(body.passkeyConfigured).toBe(false);
    expect(body.pauthConfigured).toBe(false);
  });

  it("POST /api/setup creates admin and state becomes ACTIVE", async () => {
    const e = testEnv();
    const setupRes = await setupAdmin(e);
    expect(setupRes.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    expect(stateRes.status).toBe(200);
    const body = (await stateRes.json()) as {
      state: string;
      passwordLoginEnabled: boolean;
      passkeyConfigured: boolean;
      pauthConfigured: boolean;
    };
    expect(body.state).toBe("ACTIVE");
    expect(body.passwordLoginEnabled).toBe(true);
    expect(body.passkeyConfigured).toBe(false);
    expect(body.pauthConfigured).toBe(false);
  });

  it("password login with wrong password returns 401", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const res = await loginPassword(e, "admin", "wrong-password");
    expect(res.status).toBe(401);
  });

  it("password login succeeds and sets session cookie", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const res = await loginPassword(e, "admin", "correct-password-123");
    expect(res.status).toBe(200);
    const setCookie = res.headers.get("Set-Cookie");
    expect(setCookie).toBeTruthy();
    expect(parseSetCookie(setCookie)).toBeTruthy();
  });

  it("passwordLoginEnabled=false → password login returns 403", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    await setSetting(e.DB, "password_login_enabled", "false");

    const res = await loginPassword(e, "admin", "correct-password-123");
    expect(res.status).toBe(403);

    const stateRes = await app.request("/api/system/state", {}, e);
    const body = (await stateRes.json()) as { passwordLoginEnabled: boolean };
    expect(body.passwordLoginEnabled).toBe(false);
  });

  it("cannot disable password login when no Passkey/pauth → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    expect(loginRes.status).toBe(200);
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));
    expect(cookieVal).toBeTruthy();

    const res = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookieVal}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
      e
    );
    expect(res.status).toBe(400);

    const stateRes = await app.request("/api/system/state", {}, e);
    const body = (await stateRes.json()) as { passwordLoginEnabled: boolean };
    expect(body.passwordLoginEnabled).toBe(true);
  });

  it("logout clears session", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));

    const logoutRes = await app.request(
      "/admin/api/logout",
      {
        method: "POST",
        headers: { Cookie: `admin_session=${cookieVal}` },
      },
      e
    );
    expect(logoutRes.status).toBe(200);

    // After logout, security endpoint requiring session should 401
    const res = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookieVal}`,
        },
        body: JSON.stringify({ enabled: true }),
      },
      e
    );
    expect(res.status).toBe(401);
  });
});
