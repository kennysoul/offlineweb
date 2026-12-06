import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { save115Cookies, clear115Cookies } from "../src/lib/cookies-115";
import { createUserSession } from "../src/lib/session";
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
const TORRENT_B64 =
  "ZDg6YW5ub3VuY2UzNTpodHRwOi8vdHJhY2tlci5leGFtcGxlLmNvbS9hbm5vdW5jZTQ6aW5mb2Q2Omxlbmd0aGk0ZTQ6bmFtZTg6dGVzdC50eHQxMjpwaWVjZSBsZW5ndGhpMTYzODRlNjpwaWVjZXMyMDoAAAAAAAAAAAAAAAAAAAAAAAAAAGVl";
const EXPECTED_MAGNET =
  "magnet:?xt=urn:btih:0dcbd154589e7ef57775edafcb7f1f2ef28fed75";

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

function authHeaders(cookie: string, extra?: HeadersInit): HeadersInit {
  return { Cookie: `admin_session=${cookie}`, ...extra };
}

function mock115(handlers: {
  space?: boolean;
  add?: (body: string) => Record<string, unknown> | void;
  lists?: (body: string) => Record<string, unknown>;
  del?: (body: string) => Record<string, unknown>;
  retry?: (body: string) => Record<string, unknown>;
  clear?: (body: string) => Record<string, unknown>;
}) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("ct=offline") && url.includes("ac=space")) {
      const headers = new Headers(init?.headers);
      expect(headers.get("User-Agent")).toBe(UA);
      if (handlers.space === false) {
        return new Response(JSON.stringify({ state: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ state: true, sign: "sign-admin" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    const body = String(init?.body ?? "");
    if (url.includes("ac=add_task_url") && handlers.add) {
      const resp = handlers.add(body) ?? {
        state: true,
        data: { info_hash: "abc" },
      };
      return new Response(JSON.stringify(resp), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("ac=task_lists") && handlers.lists) {
      return new Response(JSON.stringify(handlers.lists(body)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("ac=task_del") && handlers.del) {
      return new Response(JSON.stringify(handlers.del(body)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("ac=task_retry") && handlers.retry) {
      return new Response(JSON.stringify(handlers.retry(body)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("ac=task_clear") && handlers.clear) {
      return new Response(JSON.stringify(handlers.clear(body)), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("not mocked", { status: 500 });
  }) as typeof fetch;
}

describe("admin task APIs", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await clearLoginRateLimits(env.DB);
  });

  it("requires admin session on all task routes", async () => {
    const e = testEnv();
    await setupAdmin(e);

    const routes: Array<{ method: string; path: string }> = [
      { method: "GET", path: "/admin/api/tasks" },
      { method: "POST", path: "/admin/api/tasks" },
      { method: "POST", path: "/admin/api/tasks/torrent" },
      { method: "POST", path: "/admin/api/tasks/deadbeef/retry" },
      { method: "DELETE", path: "/admin/api/tasks/deadbeef" },
      { method: "POST", path: "/admin/api/tasks/clear" },
    ];

    for (const r of routes) {
      const res = await app.request(
        r.path,
        {
          method: r.method,
          headers: { "Content-Type": "application/json" },
          body: r.method === "GET" ? undefined : "{}",
        },
        e
      );
      expect(res.status, `${r.method} ${r.path}`).toBe(401);
    }
  });

  it("GET /admin/api/tasks lists all pages via mock", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    let listCalls = 0;
    mock115({
      lists: (body) => {
        listCalls += 1;
        expect(body).toContain("uid=1234567");
        expect(body).toContain("sign=sign-admin");
        if (listCalls === 1) {
          expect(body).toContain("page=1");
          return {
            state: true,
            tasks: Array.from({ length: 50 }, (_, i) => ({
              info_hash: `h${i}`,
              name: `t${i}`,
            })),
            total: 51,
          };
        }
        expect(body).toContain("page=2");
        return {
          state: true,
          tasks: [{ info_hash: "h50", name: "t50" }],
          total: 51,
        };
      },
    });

    const res = await app.request(
      "/admin/api/tasks?status=0",
      { headers: authHeaders(cookie) },
      e
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      tasks: unknown[];
      total: number;
    };
    expect(body.ok).toBe(true);
    expect(body.total).toBe(51);
    expect(body.tasks).toHaveLength(51);
    expect(listCalls).toBe(2);
  });

  it("POST /admin/api/tasks/clear as user deletes only own-path finished tasks", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const adminCookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    const createRes = await app.request(
      "/admin/api/users",
      {
        method: "POST",
        headers: {
          Cookie: `admin_session=${adminCookie}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "cid-user",
          path_id: "cid-mine",
          web_login_enabled: true,
          password: "User-Pass1!",
        }),
      },
      e
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string };
    const userSid = await createUserSession(e, created.id);

    const deleted: string[] = [];
    let clearHits = 0;
    mock115({
      lists: (body) => {
        expect(body).toContain("status=3");
        return {
          state: true,
          tasks: [
            { info_hash: "mine-done", wp_path_id: "cid-mine" },
            { info_hash: "other-done", wp_path_id: "cid-other" },
          ],
          total: 2,
        };
      },
      del: (body) => {
        const m = /hash=([^&]+)/.exec(body);
        if (m?.[1]) deleted.push(decodeURIComponent(m[1]));
        return { state: true };
      },
      clear: () => {
        clearHits += 1;
        return { state: true };
      },
    });

    const res = await app.request(
      "/admin/api/tasks/clear",
      {
        method: "POST",
        headers: {
          Cookie: `user_session=${userSid}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ flag: 0 }),
      },
      e
    );
    expect(res.status).toBe(200);
    expect(clearHits).toBe(0);
    expect(deleted).toEqual(["mine-done"]);
  });

  it("GET /admin/api/tasks filters by user path_id for web users", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const adminCookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    const createRes = await app.request(
      "/admin/api/users",
      {
        method: "POST",
        headers: {
          Cookie: `admin_session=${adminCookie}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          name: "cid-user",
          path_id: "cid-mine",
          web_login_enabled: true,
          password: "User-Pass1!",
        }),
      },
      e
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as { id: string };

    const userSid = await createUserSession(e, created.id);
    mock115({
      lists: () => ({
        state: true,
        tasks: [
          { info_hash: "a", name: "mine", wp_path_id: "cid-mine" },
          { info_hash: "b", name: "other", wp_path_id: "cid-other" },
          { info_hash: "c", name: "default", wp_path_id: "" },
        ],
        total: 3,
      }),
    });

    const res = await app.request(
      "/admin/api/tasks",
      { headers: { Cookie: `user_session=${userSid}` } },
      e
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      tasks: { info_hash: string }[];
      total: number;
    };
    expect(body.ok).toBe(true);
    expect(body.total).toBe(1);
    expect(body.tasks.map((t) => t.info_hash)).toEqual(["a"]);
  });

  it("POST /admin/api/tasks passes path override to add_task_url", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    mock115({
      add: (body) => {
        expect(body).toContain("wp_path_id=admin-cid-42");
        expect(decodeURIComponent(body)).toContain(
          "magnet:?xt=urn:btih:aabbcc"
        );
        expect(body).not.toContain("savepath=");
      },
    });

    const res = await app.request(
      "/admin/api/tasks",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({
          url: "magnet:?xt=urn:btih:aabbcc",
          path_id: "admin-cid-42",
        }),
      },
      e
    );
    expect(res.status).toBe(200);
    expect((await res.json()) as { ok: boolean }).toEqual({ ok: true });
  });

  it("POST /admin/api/tasks supports savepath /path mode", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    mock115({
      add: (body) => {
        expect(body).toContain("wp_path_id=0");
        expect(decodeURIComponent(body)).toContain("savepath=/Movies/New");
      },
    });

    const res = await app.request(
      "/admin/api/tasks",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({
          url: "ed2k://|file|x|",
          savepath: "/Movies/New",
        }),
      },
      e
    );
    expect(res.status).toBe(200);
  });

  it("POST without path uses default cloud download (no wp_path_id)", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    mock115({
      add: (body) => {
        expect(body).not.toContain("wp_path_id=");
        expect(body).not.toContain("savepath=");
      },
    });

    const res = await app.request(
      "/admin/api/tasks",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:default" }),
      },
      e
    );
    expect(res.status).toBe(200);
  });

  it("POST torrent converts and honors path override", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    mock115({
      add: (body) => {
        expect(body).toContain("wp_path_id=torrent-cid");
        expect(decodeURIComponent(body)).toContain(EXPECTED_MAGNET);
      },
    });

    const binary = Uint8Array.from(atob(TORRENT_B64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append(
      "file",
      new File([binary], "test.torrent", {
        type: "application/x-bittorrent",
      })
    );
    form.append("path_id", "torrent-cid");

    const res = await app.request(
      "/admin/api/tasks/torrent",
      {
        method: "POST",
        headers: authHeaders(cookie),
        body: form,
      },
      e
    );
    expect(res.status).toBe(200);
    expect((await res.json()) as { ok: boolean }).toEqual({ ok: true });
  });

  it("retry / delete / clear succeed with mocks", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });

    mock115({
      retry: (body) => {
        expect(body).toContain("hash=deadbeef");
        return { state: true };
      },
      del: (body) => {
        expect(body).toContain("hash=deadbeef");
        return { state: true };
      },
      clear: (body) => {
        expect(body).toContain("flag=2");
        return { state: true };
      },
    });

    const retryRes = await app.request(
      "/admin/api/tasks/deadbeef/retry",
      { method: "POST", headers: authHeaders(cookie) },
      e
    );
    expect(retryRes.status).toBe(200);

    const delRes = await app.request(
      "/admin/api/tasks/deadbeef",
      { method: "DELETE", headers: authHeaders(cookie) },
      e
    );
    expect(delRes.status).toBe(200);

    const clearRes = await app.request(
      "/admin/api/tasks/clear",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ flag: 2 }),
      },
      e
    );
    expect(clearRes.status).toBe(200);
  });

  it("no cookie → 503; captcha → 422", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    await clear115Cookies(e);

    const noCookie = await app.request(
      "/admin/api/tasks",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:x" }),
      },
      e
    );
    expect(noCookie.status).toBe(503);
    expect(((await noCookie.json()) as { error: string }).error).toBe(
      "cookie_not_configured"
    );

    await save115Cookies(e, { UID: "1234567_D1_100", CID: "c", SEID: "s" });
    mock115({
      add: () => ({
        state: false,
        errno: 911,
        verify_url: "https://captchaapi.115.com/?ac=security_code&type=web",
      }),
    });

    const captcha = await app.request(
      "/admin/api/tasks",
      {
        method: "POST",
        headers: authHeaders(cookie, {
          "Content-Type": "application/json",
        }),
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:y" }),
      },
      e
    );
    expect(captcha.status).toBe(422);
    const body = (await captcha.json()) as {
      error: string;
      verify_url: string;
    };
    expect(body.error).toBe("captcha_required");
    expect(body.verify_url).toContain("captchaapi.115.com");
  });
});
