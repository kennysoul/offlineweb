import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { setEphemeralSetting, setSetting } from "../src/lib/settings";
import {
  ensureSchema,
  clearLoginRateLimits,
  testEnv,
  getCookieFromResponse,
  fakeIdToken,
} from "./helpers";
import { LOGIN_ACCOUNT_LIMIT } from "../src/lib/login-rate-limit";

declare module "cloudflare:test" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}

async function setupAdmin(
  e: Env,
  username = "admin",
  password = "Admin-Pass1!"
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

  beforeEach(async () => {
    await clearLoginRateLimits(env.DB);
  });

  it("GET /api/system/state is NEEDS_SETUP before any admin exists", async () => {
    const e = testEnv();
    const res = await app.request("/api/system/state", {}, e);
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      state: string;
      passwordLoginEnabled: boolean;
      passkeyConfigured: boolean;
      oidcConfigured: boolean;
    };
    expect(body.state).toBe("NEEDS_SETUP");
    expect(body.passwordLoginEnabled).toBe(true);
    expect(body.passkeyConfigured).toBe(false);
    expect(body.oidcConfigured).toBe(false);
  });

  it("POST /api/setup rejects weak passwords", async () => {
    const e = testEnv();
    const short = await setupAdmin(e, "admin", "short");
    expect(short.status).toBe(400);
    expect(((await short.json()) as { error: string }).error).toBe(
      "password_too_short"
    );

    const weak = await setupAdmin(e, "admin", "alllowercase1!");
    expect(weak.status).toBe(400);
    expect(((await weak.json()) as { error: string }).error).toBe(
      "password_complexity"
    );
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
      oidcConfigured: boolean;
    };
    expect(body.state).toBe("ACTIVE");
    expect(body.passwordLoginEnabled).toBe(true);
    expect(body.passkeyConfigured).toBe(false);
    expect(body.oidcConfigured).toBe(false);
  });

  it("second POST /api/setup returns 400 already_setup and state stays ACTIVE", async () => {
    const e = testEnv();
    const first = await setupAdmin(e, "admin", "Admin-Pass1!");
    expect(first.status).toBe(200);

    const second = await setupAdmin(e, "other", "Other-Pass2!");
    expect(second.status).toBe(400);
    const err = (await second.json()) as { error: string };
    expect(err.error).toBe("already_setup");

    const stateRes = await app.request("/api/system/state", {}, e);
    const body = (await stateRes.json()) as { state: string };
    expect(body.state).toBe("ACTIVE");

    // Original admin still works; second username was not created
    expect((await loginPassword(e, "admin", "Admin-Pass1!")).status).toBe(
      200
    );
    expect((await loginPassword(e, "other", "Other-Pass2!")).status).toBe(
      401
    );
  });

  it("bare oidc_issuer does not count as oidcConfigured / alternate login", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    await setSetting(e.DB, "oidc_issuer", "https://auth.example.com");

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { oidcConfigured: boolean };
    expect(state.oidcConfigured).toBe(false);

    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");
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
    await setupAdmin(e, "admin", "Admin-Pass1!");

    const res = await loginPassword(e, "admin", "wrong-password");
    expect(res.status).toBe(401);
  });

  it("password login with unknown username returns 401", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");

    const res = await loginPassword(e, "nobody", "Admin-Pass1!");
    expect(res.status).toBe(401);
  });

  it("password login succeeds and sets session cookie", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");

    const res = await loginPassword(e, "admin", "Admin-Pass1!");
    expect(res.status).toBe(200);
    expect(getCookieFromResponse(res, "admin_session")).toBeTruthy();
  });

  it("POST /admin/api/security/password changes password after verifying current", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookie = getCookieFromResponse(loginRes, "admin_session");

    const wrong = await app.request(
      "/admin/api/security/password",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({
          currentPassword: "wrong-password",
          newPassword: "New-Pass3!a",
        }),
      },
      e
    );
    expect(wrong.status).toBe(401);

    const short = await app.request(
      "/admin/api/security/password",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({
          currentPassword: "Admin-Pass1!",
          newPassword: "short",
        }),
      },
      e
    );
    expect(short.status).toBe(400);
    expect(((await short.json()) as { error: string }).error).toBe(
      "password_too_short"
    );

    const ok = await app.request(
      "/admin/api/security/password",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({
          currentPassword: "Admin-Pass1!",
          newPassword: "New-Pass3!a",
        }),
      },
      e
    );
    expect(ok.status).toBe(200);

    expect(
      (await loginPassword(e, "admin", "Admin-Pass1!")).status
    ).toBe(401);
    expect((await loginPassword(e, "admin", "New-Pass3!a")).status).toBe(
      200
    );
  });

  it("passwordLoginEnabled=false → password login returns 403", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    await setSetting(e.DB, "password_login_enabled", "false");

    const res = await loginPassword(e, "admin", "Admin-Pass1!");
    expect(res.status).toBe(403);

    const stateRes = await app.request("/api/system/state", {}, e);
    const body = (await stateRes.json()) as { passwordLoginEnabled: boolean };
    expect(body.passwordLoginEnabled).toBe(false);
  });

  it("cannot disable password login when no Passkey/OIDC → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");

    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    expect(loginRes.status).toBe(200);
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");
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
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");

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

  beforeEach(async () => {
    await clearLoginRateLimits(env.DB);
  });

  it("after Passkey registered, password login can be disabled", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    await insertPasskeyFixture(e);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { passkeyConfigured: boolean };
    expect(state.passkeyConfigured).toBe(true);

    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");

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

  it("DELETE last Passkey while password disabled and no OIDC → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const { id } = await insertPasskeyFixture(e);

    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");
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
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const { id } = await insertPasskeyFixture(e);

    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");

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
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const res = await app.request(
      "/admin/api/passkey/register/options",
      { method: "POST" },
      e
    );
    expect(res.status).toBe(401);
  });
});

describe("auth rules: OIDC", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  beforeEach(async () => {
    await clearLoginRateLimits(env.DB);
  });

  async function sessionCookie(e: Env): Promise<string> {
    const loginRes = await loginPassword(e, "admin", "Admin-Pass1!");
    const cookieVal = getCookieFromResponse(loginRes, "admin_session");
    if (!cookieVal) throw new Error("missing session cookie");
    return cookieVal;
  }

  function mockOidcFetch(opts?: { sub?: string; token?: boolean }) {
    const originalFetch = globalThis.fetch;
    const sub = opts?.sub ?? "user-sub";
    const withToken = opts?.token !== false;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "https://auth.example.com/.well-known/openid-configuration") {
        return new Response(
          JSON.stringify({
            issuer: "https://auth.example.com",
            authorization_endpoint: "https://auth.example.com/authorize",
            token_endpoint: "https://auth.example.com/token",
            userinfo_endpoint: "https://auth.example.com/userinfo",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (withToken && url === "https://auth.example.com/token") {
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

  async function putOidc(
    e: Env,
    cookie: string,
    body: {
      issuer: string;
      clientId: string;
      clientSecret: string;
      redirectUri: string;
    }
  ) {
    const restore = mockOidcFetch({ token: false });
    try {
      return await app.request(
        "/admin/api/security/oidc",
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
    } finally {
      restore();
    }
  }

  async function bindOidcWithSub(
    e: Env,
    cookie: string,
    sub: string
  ): Promise<string> {
    const restoreDisc = mockOidcFetch({ token: false });
    let bindStart: Response;
    try {
      bindStart = await app.request(
        "/admin/api/security/oidc/bind",
        { headers: { Cookie: `admin_session=${cookie}` } },
        e
      );
    } finally {
      restoreDisc();
    }
    expect(bindStart.status).toBe(302);
    const authorizeUrl = new URL(bindStart.headers.get("Location")!);
    const state = authorizeUrl.searchParams.get("state")!;
    const attemptId = getCookieFromResponse(bindStart, "oidc_attempt");
    expect(attemptId).toBeTruthy();

    const restore = mockOidcFetch({ sub });
    try {
      const cbRes = await app.request(
        `/auth/callback?code=bind-code&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: `oidc_attempt=${attemptId}` } },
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

  it("GET /admin/api/login/oidc/start without config → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");

    const res = await app.request("/admin/api/login/oidc/start", {}, e);
    expect(res.status).toBe(400);
    const err = (await res.json()) as { error: string };
    expect(err.error).toBe("oidc_not_configured");
  });

  it("PUT oidc does not enable; password cannot be disabled until bind", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);

    const putRes = await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    expect(putRes.status).toBe(200);

    const getRes = await app.request(
      "/admin/api/security/oidc",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(getRes.status).toBe(200);
    const saved = (await getRes.json()) as {
      configured: boolean;
      issuer: string;
      clientId: string;
      redirectUri: string;
      hasClientSecret: boolean;
      clientSecret?: string;
    };
    expect(saved.configured).toBe(true);
    expect(saved.issuer).toBe("https://auth.example.com");
    expect(saved.clientId).toBe("offlineweb");
    expect(saved.redirectUri).toBe("https://offline.example.com/auth/callback");
    expect(saved.hasClientSecret).toBe(true);
    expect(saved.clientSecret).toBe("sec_test_secret");

    const keepSecretRes = await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb-renamed",
      clientSecret: "",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    expect(keepSecretRes.status).toBe(200);
    const get2 = await app.request(
      "/admin/api/security/oidc",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    const saved2 = (await get2.json()) as { clientId: string; hasClientSecret: boolean };
    expect(saved2.clientId).toBe("offlineweb-renamed");
    expect(saved2.hasClientSecret).toBe(true);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as {
      oidcConfigured: boolean;
      oidcClientConfigured: boolean;
    };
    expect(state.oidcConfigured).toBe(false);
    expect(state.oidcClientConfigured).toBe(true);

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

    const startRes = await app.request("/admin/api/login/oidc/start", {}, e);
    expect(startRes.status).toBe(400);
  });

  it("unbound login callback rejects even after successful token exchange", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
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
      `oidc_state:${attemptId}`,
      JSON.stringify({ state: oauthState, mode: "login" }),
      600
    );

    const restore = mockOidcFetch({ sub: "unbound-sub" });
    try {
      const cb = await app.request(
        `/auth/callback?code=x&state=${encodeURIComponent(oauthState)}`,
        { headers: { Cookie: `oidc_attempt=${attemptId}` } },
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
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });

    await bindOidcWithSub(e, cookie, "user-sub-1");

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as { oidcConfigured: boolean };
    expect(state.oidcConfigured).toBe(true);

    // Login start redirects when bound/enabled
    const restoreDisc = mockOidcFetch({ token: false });
    let startRes: Response;
    try {
      startRes = await app.request("/admin/api/login/oidc/start", {}, e);
    } finally {
      restoreDisc();
    }
    expect(startRes.status).toBe(302);
    const authorizeUrl = new URL(startRes.headers.get("Location")!);
    expect(authorizeUrl.pathname).toBe("/authorize");
    const stateParam = authorizeUrl.searchParams.get("state")!;
    const attemptId = getCookieFromResponse(startRes, "oidc_attempt");
    expect(attemptId).toBeTruthy();

    // Mismatched sub
    let restore = mockOidcFetch({ sub: "other-sub" });
    try {
      const bad = await app.request(
        `/auth/callback?code=login-code&state=${encodeURIComponent(stateParam)}`,
        { headers: { Cookie: `oidc_attempt=${attemptId}` } },
        e
      );
      expect(bad.status).toBe(400);
      const err = (await bad.json()) as { error: string };
      expect(err.error).toBe("sub_not_bound");
    } finally {
      restore();
    }

    // Matching sub — new login attempt
    const restoreDisc2 = mockOidcFetch({ token: false });
    let start2: Response;
    try {
      start2 = await app.request("/admin/api/login/oidc/start", {}, e);
    } finally {
      restoreDisc2();
    }
    const state2 = new URL(start2.headers.get("Location")!).searchParams.get(
      "state"
    )!;
    const attempt2 = getCookieFromResponse(start2, "oidc_attempt")!;
    restore = mockOidcFetch({ sub: "user-sub-1" });
    try {
      const ok = await app.request(
        `/auth/callback?code=login-code-2&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: `oidc_attempt=${attempt2}` } },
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
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindOidcWithSub(e, cookie, "user-sub-iso");

    const restoreDisc = mockOidcFetch({ token: false });
    let a: Response;
    let b: Response;
    try {
      a = await app.request("/admin/api/login/oidc/start", {}, e);
      b = await app.request("/admin/api/login/oidc/start", {}, e);
    } finally {
      restoreDisc();
    }
    expect(a.status).toBe(302);
    expect(b.status).toBe(302);
    const stateA = new URL(a.headers.get("Location")!).searchParams.get("state")!;
    const attemptA = getCookieFromResponse(a, "oidc_attempt")!;
    const attemptB = getCookieFromResponse(b, "oidc_attempt")!;
    expect(attemptA).not.toBe(attemptB);

    const restore = mockOidcFetch({ sub: "user-sub-iso" });
    try {
      // First attempt still valid after second start
      const cb = await app.request(
        `/auth/callback?code=iso&state=${encodeURIComponent(stateA)}`,
        { headers: { Cookie: `oidc_attempt=${attemptA}` } },
        e
      );
      expect(cb.status).toBe(302);
    } finally {
      restore();
    }
  });

  it("CSRF rejects mutating /admin/api with bad Origin", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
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

  it("DELETE oidc while password disabled and no Passkey → 400", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindOidcWithSub(e, cookie, "user-sub-del");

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
      "/admin/api/security/oidc",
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

  it("DELETE oidc/bind unbinds admin identity but keeps client config", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindOidcWithSub(e, cookie, "user-sub-unbind");

    const unbindRes = await app.request(
      "/admin/api/security/oidc/bind",
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(unbindRes.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as {
      oidcConfigured: boolean;
      oidcClientConfigured: boolean;
    };
    expect(state.oidcConfigured).toBe(false);
    expect(state.oidcClientConfigured).toBe(true);
  });

  it("DELETE oidc allowed when password login still enabled", async () => {
    const e = testEnv();
    await setupAdmin(e, "admin", "Admin-Pass1!");
    const cookie = await sessionCookie(e);
    await putOidc(e, cookie, {
      issuer: "https://auth.example.com",
      clientId: "offlineweb",
      clientSecret: "sec_test_secret",
      redirectUri: "https://offline.example.com/auth/callback",
    });
    await bindOidcWithSub(e, cookie, "user-sub-del2");

    const delRes = await app.request(
      "/admin/api/security/oidc",
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delRes.status).toBe(200);

    const stateRes = await app.request("/api/system/state", {}, e);
    const state = (await stateRes.json()) as {
      oidcConfigured: boolean;
      oidcClientConfigured: boolean;
    };
    expect(state.oidcConfigured).toBe(false);
    expect(state.oidcClientConfigured).toBe(false);
  });
});

describe("login rate limit (D1)", () => {
  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  beforeEach(async () => {
    await clearLoginRateLimits(env.DB);
  });

  it("password login returns 429 after account window is exceeded", async () => {
    const e = testEnv();
    await setupAdmin(e, "ratelimit-admin", "Admin-Pass1!");
    await clearLoginRateLimits(env.DB);

    for (let i = 0; i < LOGIN_ACCOUNT_LIMIT; i++) {
      const res = await loginPassword(e, "ratelimit-admin", "wrong-password");
      expect(res.status).toBe(401);
    }

    const limited = await loginPassword(e, "ratelimit-admin", "wrong-password");
    expect(limited.status).toBe(429);
    expect(((await limited.json()) as { error: string }).error).toBe(
      "rate_limited"
    );
    expect(limited.headers.get("Retry-After")).toBeTruthy();
  });
});
