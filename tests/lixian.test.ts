import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import {
  clear115Cookies,
  load115Cookies,
  save115Cookies,
} from "../src/lib/cookies-115";
import {
  addTaskUrl,
  clearTasks,
  deleteTask,
  get115Auth,
  listTasks,
  verify115Cookies,
} from "../src/services/lixian";
import { pollAndMaybeSave } from "../src/services/qr-login";
import {
  ensureSchema,
  clearLoginRateLimits,
  testEnv,
  getCookieFromResponse,
} from "./helpers";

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
        password: "Admin-Pass1!",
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
        password: "Admin-Pass1!",
      }),
    },
    e
  );
  const val = getCookieFromResponse(res, "admin_session");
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
        return new Response(
          JSON.stringify({ state: true, sign: "sign-abc" }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
      if (url.includes("ac=add_task_url")) {
        const headers = new Headers(init?.headers);
        expect(headers.get("User-Agent")).toBe(UA);
        expect(headers.get("Cache-Control")).toBe("no-cache");
        expect(init?.method).toBe("POST");
        const body = String(init?.body ?? "");
        expect(body).toContain("url=");
        expect(body).toContain("uid=1234567");
        expect(body).toContain("sign=sign-abc");
        expect(body).not.toContain("time=");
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
    await clear115Cookies(e);

    const result = await addTaskUrl(e, { url: "magnet:?xt=urn:btih:bb" });
    expect(result.ok).toBe(false);
    expect(result.message).toBe("cookie_not_configured");
  });

  it("addTaskUrl with stored but invalid cookies returns cookie_invalid", async () => {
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

    const result = await addTaskUrl(e, { url: "magnet:?xt=urn:btih:cc" });
    expect(result.ok).toBe(false);
    expect(result.message).toBe("cookie_invalid");
  });

  it("space network failure maps to upstream_unavailable (not cookie_invalid)", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "2b_D1_2",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        return new Response("bad gateway", { status: 502 });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const verified = await verify115Cookies(e);
    expect(verified.ok).toBe(false);
    expect(verified.status).toBe("upstream");
    expect(verified.message).toBe("upstream_unavailable");

    const listed = await listTasks(e);
    expect(listed.ok).toBe(false);
    expect(listed.message).toBe("upstream_unavailable");
  }, 15_000);

  it("retries transient space failure once then succeeds", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "2b2_D1_2",
      CID: "c",
      SEID: "s",
    });

    let spaceHits = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        spaceHits += 1;
        if (spaceHits === 1) {
          return new Response("bad gateway", { status: 502 });
        }
        return new Response(JSON.stringify({ state: true, sign: "sign-ok" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const verified = await verify115Cookies(e);
    expect(verified.ok).toBe(true);
    expect(spaceHits).toBe(2);
  }, 15_000);

  it("state ok without sign is cookie_invalid for both verify and list", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "2c_D1_2",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        return new Response(JSON.stringify({ state: 1 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const verified = await verify115Cookies(e);
    expect(verified.ok).toBe(false);
    expect(verified.status).toBe("invalid");
    expect(verified.message).toBe("cookie_invalid");

    const listed = await listTasks(e);
    expect(listed.ok).toBe(false);
    expect(listed.message).toBe("cookie_invalid");
  });

  it("get115Auth coerces numeric sign to string", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "3_D1_3",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        return new Response(JSON.stringify({ state: true, sign: 9876543210 }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input);
    }) as typeof fetch;

    const auth = await get115Auth(e);
    expect(auth?.sign).toBe("9876543210");
  });

  it("listTasks succeeds with mocked task_lists", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "4_D1_4",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("ac=space")) {
        return new Response(JSON.stringify({ state: true, sign: "ls" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ac=task_lists")) {
        expect(init?.method).toBe("POST");
        const body = String(init?.body ?? "");
        expect(body).toContain("uid=4");
        expect(body).toContain("sign=ls");
        return new Response(
          JSON.stringify({
            state: true,
            tasks: [{ info_hash: "h1", name: "t1" }],
            total: 1,
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const result = await listTasks(e);
    expect(result.ok).toBe(true);
    expect(result.total).toBe(1);
    expect(result.tasks).toHaveLength(1);
  });

  it("deleteTask and clearTasks succeed with mocks", async () => {
    const e = testEnv();
    await save115Cookies(e, {
      UID: "5_D1_5",
      CID: "c",
      SEID: "s",
    });

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("ac=space")) {
        return new Response(JSON.stringify({ state: true, sign: "op" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ac=task_del")) {
        const body = String(init?.body ?? "");
        expect(body).toContain("hash=deadbeef");
        return new Response(JSON.stringify({ state: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("ac=task_clear")) {
        const body = String(init?.body ?? "");
        expect(body).toContain("flag=0");
        return new Response(JSON.stringify({ state: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    expect((await deleteTask(e, "deadbeef")).ok).toBe(true);
    expect((await clearTasks(e, 0)).ok).toBe(true);
  });

  it("QR poll status 2 exchanges and saves cookies", async () => {
    const e = testEnv();
    await clear115Cookies(e);

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith("https://qrcodeapi.115.com/get/status/")) {
        return new Response(JSON.stringify({ data: { status: 2 } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.includes("passportapi.115.com") && url.includes("login/qrcode")) {
        expect(init?.method).toBe("POST");
        return new Response(
          JSON.stringify({
            state: true,
            data: {
              cookie: {
                UID: "888_A1_1",
                CID: "qr-cid",
                SEID: "qr-seid",
                KID: "qr-kid",
              },
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return originalFetch(input, init);
    }) as typeof fetch;

    const result = await pollAndMaybeSave(e, {
      uid: "qr-uid-token",
      time: 1000,
      sign: "qr-sign",
      appType: "alipaymini",
    });
    expect(result.done).toBe(true);
    expect(result.status).toBe(2);

    const stored = await load115Cookies(e);
    expect(stored?.UID).toBe("888_A1_1");
    expect(stored?.CID).toBe("qr-cid");
    expect(stored?.SEID).toBe("qr-seid");
  });
});

describe("admin cookie routes", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await clearLoginRateLimits(env.DB);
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

  it("GET /admin/api/cookies returns full text for admin", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const empty = await app.request(
      "/admin/api/cookies",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(empty.status).toBe(200);
    expect(await empty.json()).toEqual({ configured: false, text: "" });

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

    const got = await app.request(
      "/admin/api/cookies",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(got.status).toBe(200);
    const body = (await got.json()) as { configured: boolean; text: string };
    expect(body.configured).toBe(true);
    expect(body.text).toContain("UID=9_D1_9");
    expect(body.text).toContain("CID=c");
    expect(body.text).toContain("SEID=s");

    const unauth = await app.request("/admin/api/cookies", {}, e);
    expect(unauth.status).toBe(401);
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
    const verifyBody = (await verifyRes.json()) as {
      ok: boolean;
      status?: string;
    };
    expect(verifyBody.ok).toBe(true);
    expect(verifyBody.status).toBe("ok");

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
