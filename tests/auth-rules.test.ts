import { describe, it, expect, beforeAll } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { setEphemeralSetting, setSetting } from "../src/lib/settings";
import {
  ensureSchema,
  testEnv,
  parseSetCookie,
  getCookieFromResponse,
  fakeIdToken,
} from "./helpers";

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

  it("POST /api/setup rejects password shorter than 8", async () => {
    const e = testEnv();
    const res = await setupAdmin(e, "admin", "short");
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error: string };
    expect(err.error).toBe("password_too_short");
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

  it("second POST /api/setup returns 400 already_setup and state stays ACTIVE", async () => {
    const e = testEnv();
    const first = await setupAdmin(e, "admin", "correct-password-123");
    expect(first.status).toBe(200);

    const second = await setupAdmin(e, "other", "another-password-456");
    expect(second.status).toBe(400);
    const err = (await second.json()) as { error: string };
    expect(err.error).toBe("already_setup");

    const stateRes = await app.request("/api/system/state", {}, e);
    const body = (await stateRes.json()) as { state: string };
    expect(body.state).toBe("ACTIVE");

    // Original admin still works; second username was not created
    expect((await loginPassword(e, "admin", "correct-password-123")).status).toBe(
      200
    );
    expect((await loginPassword(e, "other", "another-password-456")).status).toBe(
      401
    );
  });

  it("bare pauth_issuer does not count as pauthConfigured / alternate login", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    await setSetting(e.DB, "pauth_issuer", "https://auth.example.com");

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { pauthConfigured: boolean };
    expect(state.pauthConfigured).toBe(false);

    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));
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
  });

  it("password login with wrong password returns 401", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const res = await loginPassword(e, "admin", "wrong-password");
    expect(res.status).toBe(401);
  });

  it("password login with unknown username returns 401", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const res = await loginPassword(e, "nobody", "correct-password-123");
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

/**
 * Passkey guard tests use DB fixtures (no live authenticator).
 * Crypto accept/reject for verifyAuthentication lives in tests/webauthn.test.ts;
 * these cases lock password-disable and last-alternate-login rules.
 */
async function insertPasskeyFixture(
  e: Env,
  opts?: { id?: string; credentialId?: string }
): Promise<{ id: string; adminId: string }> {
  const admin = await e.DB.prepare("SELECT id FROM admins LIMIT 1").first<{
    id: string;
  }>();
  if (!admin) throw new Error("no admin");
  const id = opts?.id ?? crypto.randomUUID();
  const credentialId = opts?.credentialId ?? `cred-${id}`;
  await e.DB.prepare(
    `INSERT INTO admin_passkeys (id, admin_id, name, credential_id, public_key, counter)
     VALUES (?1, ?2, ?3, ?4, ?5, 0)`
  )
    .bind(id, admin.id, "test-key", credentialId, "fake-public-key-b64")
    .run();
  return { id, adminId: admin.id };
}

describe("auth rules: Passkey guards", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  it("after Passkey registered, password login can be disabled", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    await insertPasskeyFixture(e);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { passkeyConfigured: boolean };
    expect(state.passkeyConfigured).toBe(true);

    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));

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
    expect(res.status).toBe(200);

    const after = await app.request("/api/system/state", {}, e);
    const body = (await after.json()) as { passwordLoginEnabled: boolean };
    expect(body.passwordLoginEnabled).toBe(false);
  });

  it("DELETE last Passkey while password disabled and no pauth → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const { id } = await insertPasskeyFixture(e);

    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));
    expect(cookieVal).toBeTruthy();

    // Disable password now that we have a session (passkey is the alternate)
    const disableRes = await app.request(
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
    expect(disableRes.status).toBe(200);

    const res = await app.request(
      `/admin/api/passkey/${id}`,
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookieVal}` },
      },
      e
    );
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error: string };
    expect(err.error).toBe("cannot_remove_last_login_method");

    const count = await e.DB.prepare(
      "SELECT COUNT(*) AS n FROM admin_passkeys"
    ).first<{ n: number }>();
    expect(count?.n).toBe(1);
  });

  it("DELETE Passkey allowed when password login still enabled", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const { id } = await insertPasskeyFixture(e);

    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));

    const res = await app.request(`/admin/api/passkey/${id}`, {
      method: "DELETE",
      headers: { Cookie: `admin_session=${cookieVal}` },
    }, e);
    expect(res.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { passkeyConfigured: boolean };
    expect(state.passkeyConfigured).toBe(false);
  });

  it("register options requires admin session", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const res = await app.request(
      "/admin/api/passkey/register/options",
      { method: "POST" },
      e
    );
    expect(res.status).toBe(401);
  });
});

describe("auth rules: pauth OIDC", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  async function sessionCookie(e: Env): Promise<string> {
    const loginRes = await loginPassword(e, "admin", "correct-password-123");
    const cookieVal = parseSetCookie(loginRes.headers.get("Set-Cookie"));
    if (!cookieVal) throw new Error("missing session cookie");
    return cookieVal;
  }

  async function putPauth(
    e: Env,
    cookie: string,
    body: {
      issuer: string;
      clientId: string;
      clientSecret: string;
      redirectUri: string;
    }
  ) {
    return app.request(
      "/admin/api/security/pauth",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify(body),
      },
      e
    );
  }

  function mockTokenFetch(sub: string) {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.example.com/api/l2/token") {
        return new Response(
          JSON.stringify({
            access_token: "atok",
            id_token: fakeIdToken(sub),
            token_type: "Bearer",
            expires_in: 300,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;
    return () => {
      globalThis.fetch = originalFetch;
    };
  }

  async function bindPauthWithSub(
    e: Env,
    cookie: string,
    sub: string
  ): Promise<string> {
    const bindStart = await app.request(
      "/admin/api/security/pauth/bind",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(bindStart.status).toBe(302);
    const authorizeUrl = new URL(bindStart.headers.get("Location")!);
    const state = authorizeUrl.searchParams.get("state")!;
    const attemptId = getCookieFromResponse(bindStart, "pauth_oidc_attempt");
    expect(attemptId).toBeTruthy();

    const restore = mockTokenFetch(sub);
    try {
      const cbRes = await app.request(
        `/auth/callback?code=bind-code&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: `pauth_oidc_attempt=${attemptId}` } },
        e
      );
      expect(cbRes.status).toBe(302);
      const sessionVal = getCookieFromResponse(cbRes, "admin_session");
      expect(sessionVal).toBeTruthy();
      return sessionVal!;
    } finally {
      restore();
    }
  }

  it("GET /admin/api/login/pauth/start without config → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");

    const res = await app.request("/admin/api/login/pauth/start", {}, e);
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error: string };
    expect(err.error).toBe("pauth_not_configured");
  });

  it("PUT pauth does not enable; password cannot be disabled until bind", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);

    const putRes = await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    expect(putRes.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as {
      pauthConfigured: boolean;
      pauthClientConfigured: boolean;
    };
    expect(state.pauthConfigured).toBe(false);
    expect(state.pauthClientConfigured).toBe(true);

    const disableRes = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
      e
    );
    expect(disableRes.status).toBe(400);

    const startRes = await app.request("/admin/api/login/pauth/start", {}, e);
    expect(startRes.status).toBe(400);
  });

  it("unbound login callback rejects even after successful token exchange", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);
    await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });

    // Login-mode attempt without any bound sub must not create a session.
    const attemptId = crypto.randomUUID();
    const oauthState = crypto.randomUUID();
    await setEphemeralSetting(
      e.DB,
      `pauth_oidc_state:${attemptId}`,
      JSON.stringify({ state: oauthState, mode: "login" }),
      600
    );

    const restore = mockTokenFetch("unbound-sub");
    try {
      const cb = await app.request(
        `/auth/callback?code=x&state=${encodeURIComponent(oauthState)}`,
        { headers: { Cookie: `pauth_oidc_attempt=${attemptId}` } },
        e
      );
      expect(cb.status).toBe(400);
      const err = (await cb.json()) as { error: string };
      expect(err.error).toBe("sub_not_bound");
      expect(getCookieFromResponse(cb, "admin_session")).toBeNull();
    } finally {
      restore();
    }
  });

  it("bind then matching sub logs in; mismatched sub rejected", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);
    await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });

    await bindPauthWithSub(e, cookie, "user-sub-1");

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { pauthConfigured: boolean };
    expect(state.pauthConfigured).toBe(true);

    // Login start redirects when bound/enabled
    const startRes = await app.request("/admin/api/login/pauth/start", {}, e);
    expect(startRes.status).toBe(302);
    const authorizeUrl = new URL(startRes.headers.get("Location")!);
    expect(authorizeUrl.pathname).toBe("/api/l2/authorize");
    const stateParam = authorizeUrl.searchParams.get("state")!;
    const attemptId = getCookieFromResponse(startRes, "pauth_oidc_attempt");
    expect(attemptId).toBeTruthy();

    // Mismatched sub
    let restore = mockTokenFetch("other-sub");
    try {
      const bad = await app.request(
        `/auth/callback?code=login-code&state=${encodeURIComponent(stateParam)}`,
        { headers: { Cookie: `pauth_oidc_attempt=${attemptId}` } },
        e
      );
      expect(bad.status).toBe(400);
      const err = (await bad.json()) as { error: string };
      expect(err.error).toBe("sub_not_bound");
    } finally {
      restore();
    }

    // Matching sub — new login attempt
    const start2 = await app.request("/admin/api/login/pauth/start", {}, e);
    const state2 = new URL(start2.headers.get("Location")!).searchParams.get(
      "state"
    )!;
    const attempt2 = getCookieFromResponse(start2, "pauth_oidc_attempt")!;
    restore = mockTokenFetch("user-sub-1");
    try {
      const ok = await app.request(
        `/auth/callback?code=login-code-2&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `pauth_oidc_attempt=${attempt2}` } },
        e
      );
      expect(ok.status).toBe(302);
      const sessionVal = getCookieFromResponse(ok, "admin_session");
      expect(sessionVal).toBeTruthy();

      const probe = await app.request(
        "/admin/api/security/password-login",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: `admin_session=${sessionVal}`,
          },
          body: JSON.stringify({ enabled: true }),
        },
        e
      );
      expect(probe.status).toBe(200);
    } finally {
      restore();
    }

    // After bind, password can be disabled
    const disableRes = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
      e
    );
    expect(disableRes.status).toBe(200);
  });

  it("OIDC attempt cookies are isolated (second start does not clobber first)", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);
    await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindPauthWithSub(e, cookie, "user-sub-iso");

    const a = await app.request("/admin/api/login/pauth/start", {}, e);
    const b = await app.request("/admin/api/login/pauth/start", {}, e);
    expect(a.status).toBe(302);
    expect(b.status).toBe(302);
    const stateA = new URL(a.headers.get("Location")!).searchParams.get("state")!;
    const attemptA = getCookieFromResponse(a, "pauth_oidc_attempt")!;
    const attemptB = getCookieFromResponse(b, "pauth_oidc_attempt")!;
    expect(attemptA).not.toBe(attemptB);

    const restore = mockTokenFetch("user-sub-iso");
    try {
      // First attempt still valid after second start
      const cb = await app.request(
        `/auth/callback?code=iso&state=${encodeURIComponent(stateA)}`,
        { headers: { Cookie: `pauth_oidc_attempt=${attemptA}` } },
        e
      );
      expect(cb.status).toBe(302);
    } finally {
      restore();
    }
  });

  it("CSRF rejects mutating /admin/api with bad Origin", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);

    const res = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
          Origin: "https://evil.example.com",
        },
        body: JSON.stringify({ enabled: true }),
      },
      e
    );
    expect(res.status).toBe(403);
    const err = (await res.json()) as { error: string };
    expect(err.error).toBe("csrf_origin_mismatch");
  });

  it("DELETE pauth while password disabled and no Passkey → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);
    await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindPauthWithSub(e, cookie, "user-sub-del");

    const disableRes = await app.request(
      "/admin/api/security/password-login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
      e
    );
    expect(disableRes.status).toBe(200);

    const delRes = await app.request(
      "/admin/api/security/pauth",
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delRes.status).toBe(400);
    const err = (await delRes.json()) as { error: string };
    expect(err.error).toBe("cannot_remove_last_login_method");
  });

  it("DELETE pauth allowed when password login still enabled", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "correct-password-123");
    const cookie = await sessionCookie(e);
    await putPauth(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindPauthWithSub(e, cookie, "user-sub-del2");

    const delRes = await app.request(
      "/admin/api/security/pauth",
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delRes.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as {
      pauthConfigured: boolean;
      pauthClientConfigured: boolean;
    };
    expect(state.pauthConfigured).toBe(false);
    expect(state.pauthClientConfigured).toBe(false);
  });
});
