import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { save115Cookies } from "../src/lib/cookies-115";
import { addTaskUrl, get115Auth } from "../src/services/lixian";
import { ensureSchema, testEnv, parseSetCookie } from "./helpers";

declare module "cloudflare:test" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}

const UA = "Mozilla/5.0 115Browser/35.6.0.3";

async function setupAdmin(e: Env) {
  await app.request(
    "/api/setup",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "correct-password-123",
      }),
    },
    e
  );
}

async function sessionCookie(e: Env): Promise<string> {
  const res = await app.request(
    "/admin/api/login/password",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: "admin",
        password: "correct-password-123",
      }),
    },
    e
  );
  const val = parseSetCookie(res.headers.get("Set-Cookie"));
  if (!val) throw new Error("missing session");
  return val;
}

describe("lixian client", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("addTaskUrl succeeds when space + add_task_url mocked", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("ct=offline") && url.includes("ac=space")) {
        expect(init?.headers).toBeTruthy();
        const headers = new Headers(init?.headers);
        expect(headers.get("User-Agent")).toBe(UA);
        expect(headers.get("Cookie")).toContain("UID=");
        return new Response(JSON.stringify({ state: true, sign: "sign-abc" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ac=add_task_url")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("User-Agent")).toBe(UA);
        expect(init?.method).toBe("POST");
        const body = String(init?.body ?? "");
        expect(body).toContain("url=");
        expect(body).toContain("uid=1234567");
        expect(body).toContain("sign=sign-abc");
        expect(body).toContain("wp_path_id=12345");
        return new Response(
          JSON.stringify({ state: true, data: { info_hash: "abc" } }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const result = await addTaskUrl(e, {
      url: "magnet:?xt=urn:btih:deadbeef",
      wp_path_id: "12345",
    });
    expect(result.ok).toBe(true);
  });

  it("addTaskUrl returns verify_url on errno 911", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "1_D1_1",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("ac=space")) {
        return new Response(JSON.stringify({ state: true, sign: "sg" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ac=add_task_url")) {
        return new Response(
          JSON.stringify({
            state: false,
            errno: 911,
            verify_url: "https://captchaapi.115.com/?ac=security_code&type=web",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const result = await addTaskUrl(e, { url: "magnet:?xt=urn:btih:aa" });
    expect(result.ok).toBe(false);
    expect(result.errno).toBe(911);
    expect(result.verify_url).toContain("captchaapi.115.com");
  });

  it("addTaskUrl without cookie maps to cookie_not_configured (503)", async () => {
    const e = testEnv();
    // Ensure no leftover cookie from prior tests in shared D1
    const { clear115Cookies } = await import("../src/lib/cookies-115");
    await clear115Cookies(e);

    const result = await addTaskUrl(e, { url: "magnet:?xt=urn:btih:bb" });
    expect(result.ok).toBe(false);
    expect(result.message).toBe("cookie_not_configured");
  });

  it("get115Auth returns null when space state is not true", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "2_D1_2",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("ac=space")) {
        return new Response(JSON.stringify({ state: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const auth = await get115Auth(e);
    expect(auth).toBeNull();
  });
});

describe("admin cookie routes", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("PUT /admin/api/cookies requires admin and stores encrypted paste", async () => {
    const e = testEnv();
    await setupAdmin(e);

    const unauth = await app.request(
      "/admin/api/cookies",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "UID=1; CID=2; SEID=3" }),
      },
      e
    );
    expect(unauth.status).toBe(401);

    const cookie = await sessionCookie(e);
    const putRes = await app.request(
      "/admin/api/cookies",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({
          text: "Cookie: UID=1234567_D1_1; CID=abc; SEID=xyz",
        }),
      },
      e
    );
    expect(putRes.status).toBe(200);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("ac=space")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("Cookie")).toContain("UID=1234567_D1_1");
        return new Response(JSON.stringify({ state: true, sign: "s1" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const auth = await get115Auth(e);
    expect(auth?.uid).toBe("1234567");
    expect(auth?.sign).toBe("s1");
  });

  it("POST verify and DELETE cookies require admin", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    await app.request(
      "/admin/api/cookies",
      {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ text: "UID=9_D1_9; CID=c; SEID=s" }),
      },
      e
    );

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        return new Response(JSON.stringify({ state: true, sign: "ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const verifyUnauth = await app.request(
      "/admin/api/cookies/verify",
      { method: "POST" },
      e
    );
    expect(verifyUnauth.status).toBe(401);

    const verifyRes = await app.request(
      "/admin/api/cookies/verify",
      {
        method: "POST",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(verifyRes.status).toBe(200);
    const verifyBody = (await verifyRes.json()) as { ok: boolean };
    expect(verifyBody.ok).toBe(true);

    const delRes = await app.request(
      "/admin/api/cookies",
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delRes.status).toBe(200);

    const after = await addTaskUrl(e, { url: "magnet:?xt=urn:btih:cc" });
    expect(after.message).toBe("cookie_not_configured");
  });
});
