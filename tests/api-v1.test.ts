import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { env } from "cloudflare:test";
import type { Env } from "../src/env";
import app from "../src/index";
import { save115Cookies, clear115Cookies } from "../src/lib/cookies-115";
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

async function createUserWithToken(
  e: Env,
  cookie: string,
  opts: { name: string; path_id: string }
): Promise<{ id: string; token: string }> {
  const createRes = await app.request(
    "/admin/api/users",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `admin_session=${cookie}`,
      },
      body: JSON.stringify(opts),
    },
    e
  );
  expect(createRes.status).toBe(200);
  const created = (await createRes.json()) as { id: string; token: string };
  expect(created.token).toBeTruthy();
  return { id: created.id, token: created.token };
}

function mockSpaceAndAdd(
  assertBody?: (body: string) => void,
  addResponse?: Record<string, unknown>
) {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("ct=offline") && url.includes("ac=space")) {
      const headers = new Headers(init?.headers);
      expect(headers.get("User-Agent")).toBe(UA);
      return new Response(JSON.stringify({ state: true, sign: "sign-abc" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (url.includes("ac=add_task_url")) {
      const body = String(init?.body ?? "");
      assertBody?.(body);
      return new Response(
        JSON.stringify(
          addResponse ?? {
            state: true,
            data: { info_hash: "abc" },
          }
        ),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("not mocked", { status: 500 });
  }) as typeof fetch;
}

describe("API users and /api/v1", () => {
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    await ensureSchema(env.DB);
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    await clearLoginRateLimits(env.DB);
  });

  it("admin CRUD: create, list, patch, token generate/reveal, disable", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const createRes = await app.request(
      "/admin/api/users",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ name: "alice", path_id: "cid-bound-1" }),
      },
      e
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      id: string;
      name: string;
      path_id: string;
      enabled: boolean;
      token: string;
    };
    expect(created.name).toBe("alice");
    expect(created.path_id).toBe("cid-bound-1");
    expect((created as { path_alias?: string }).path_alias).toBe("");
    expect(created.enabled).toBe(true);
    expect(created.token.length).toBeGreaterThan(16);
    expect(created).not.toHaveProperty("token_hash");

    const listRes = await app.request(
      "/admin/api/users",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      users: Array<{ id: string; token?: string }>;
    };
    expect(list.users.some((u) => u.id === created.id)).toBe(true);
    expect(list.users.find((u) => u.id === created.id)).not.toHaveProperty(
      "token"
    );

    const revealRes = await app.request(
      `/admin/api/users/${created.id}/token`,
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(revealRes.status).toBe(200);
    const revealed = (await revealRes.json()) as { token: string };
    expect(revealed.token).toBe(created.token);

    const rotateRes = await app.request(
      `/admin/api/users/${created.id}/token`,
      {
        method: "POST",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(rotateRes.status).toBe(200);
    const { token } = (await rotateRes.json()) as { token: string };
    expect(token).not.toBe(created.token);

    const patchRes = await app.request(
      `/admin/api/users/${created.id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ path_id: "cid-updated", enabled: false }),
      },
      e
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      path_id: string;
      enabled: boolean;
    };
    expect(patched.path_id).toBe("cid-updated");
    expect(patched.enabled).toBe(false);

    const delRes = await app.request(
      `/admin/api/users/${created.id}`,
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delRes.status).toBe(200);

    const listAfter = await app.request(
      "/admin/api/users",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    const after = (await listAfter.json()) as { users: Array<{ id: string }> };
    expect(after.users.some((u) => u.id === created.id)).toBe(false);

    const delMissing = await app.request(
      `/admin/api/users/${created.id}`,
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delMissing.status).toBe(404);
  });

  it("list includes admin with role; admin token works for /api/v1/me", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const listRes = await app.request(
      "/admin/api/users",
      { headers: { Cookie: `admin_session=${cookie}` } },
      e
    );
    expect(listRes.status).toBe(200);
    const list = (await listRes.json()) as {
      users: Array<{ id: string; role: string; name: string }>;
    };
    const admin = list.users.find((u) => u.role === "admin");
    expect(admin).toBeTruthy();
    expect(admin!.name).toBe("admin");

    const tokenRes = await app.request(
      `/admin/api/users/${admin!.id}/token`,
      {
        method: "POST",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(tokenRes.status).toBe(200);
    const { token } = (await tokenRes.json()) as { token: string };
    expect(token.length).toBeGreaterThan(16);

    const me = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${token}` } },
      e
    );
    expect(me.status).toBe(200);
    const body = (await me.json()) as { name: string; enabled: boolean };
    expect(body.name).toBe("admin");
    expect(body.enabled).toBe(true);

    const delAdmin = await app.request(
      `/admin/api/users/${admin!.id}`,
      {
        method: "DELETE",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(delAdmin.status).toBe(400);
  });

  it("GET /api/v1/me returns name/path_id/enabled without token", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "bob",
      path_id: "path-bob",
    });

    const res = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${token}` } },
      e
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ name: "bob", path_id: "path-bob", enabled: true });
    expect(body).not.toHaveProperty("token");
  });

  it("create user accepts path_alias", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const createRes = await app.request(
      "/admin/api/users",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({
          name: "kenny",
          path_id: "cid-movies",
          path_alias: "电影库",
        }),
      },
      e
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      path_id: string;
      path_alias: string;
    };
    expect(created.path_id).toBe("cid-movies");
    expect(created.path_alias).toBe("电影库");
  });

  it("empty path_id is allowed; tasks omit wp_path_id (115 default 云下载)", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const createRes = await app.request(
      "/admin/api/users",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ name: "default-path", path_id: "" }),
      },
      e
    );
    expect(createRes.status).toBe(200);
    const created = (await createRes.json()) as {
      id: string;
      path_id: string;
      token: string;
    };
    expect(created.path_id).toBe("");
    const { token } = created;
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    mockSpaceAndAdd((body) => {
      expect(body).not.toContain("wp_path_id=");
      expect(body).not.toContain("savepath=");
    });

    const res = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: "magnet:?xt=urn:btih:defaultpath",
          path_id: "client-should-ignore",
        }),
      },
      e
    );
    expect(res.status).toBe(200);
  });

  it("POST /api/v1/tasks forces wp_path_id; rejects absolute savepath; ignores path_id", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "cid-user",
      path_id: "bound-cid-999",
    });
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    const bad = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: "magnet:?xt=urn:btih:deadbeef",
          savepath: "/evil-path",
          path_id: "client-path",
          wp_path_id: "client-wp",
        }),
      },
      e
    );
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toBe(
      "invalid_savepath"
    );

    mockSpaceAndAdd((body) => {
      expect(body).toContain("wp_path_id=bound-cid-999");
      expect(body).not.toContain("client-path");
      expect(body).not.toContain("client-wp");
      expect(decodeURIComponent(body)).toContain("magnet:?xt=urn:btih:deadbeef");
    });

    const okRes = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: "magnet:?xt=urn:btih:deadbeef",
          path_id: "client-path",
          wp_path_id: "client-wp",
        }),
      },
      e
    );
    expect(okRes.status).toBe(200);
    expect(((await okRes.json()) as { ok: boolean }).ok).toBe(true);
  });

  it("POST /api/v1/tasks accepts relative path/savepath under bound CID", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "folder-user",
      path_id: "bound-cid-folder",
    });
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    mockSpaceAndAdd((body) => {
      expect(body).toContain("wp_path_id=bound-cid-folder");
      const params = new URLSearchParams(body);
      expect(params.get("savepath")).toBe("My Folder");
    });

    const res = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          url: "magnet:?xt=urn:btih:cafe",
          path: "My Folder",
        }),
      },
      e
    );
    expect(res.status).toBe(200);
    expect(((await res.json()) as { ok: boolean }).ok).toBe(true);
  });

  it("disabled user gets 401 on /api/v1", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { id, token } = await createUserWithToken(e, cookie, {
      name: "disabled-user",
      path_id: "p1",
    });

    const patchRes = await app.request(
      `/admin/api/users/${id}`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: `admin_session=${cookie}`,
        },
        body: JSON.stringify({ enabled: false }),
      },
      e
    );
    expect(patchRes.status).toBe(200);

    const meRes = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${token}` } },
      e
    );
    expect(meRes.status).toBe(401);

    const taskRes = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:x" }),
      },
      e
    );
    expect(taskRes.status).toBe(401);
  });

  it("API token cannot access /admin/api/*", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "no-admin",
      path_id: "p2",
    });

    const res = await app.request(
      "/admin/api/users",
      { headers: { Authorization: `Bearer ${token}` } },
      e
    );
    expect(res.status).toBe(401);
  });

  it("no cookie → 503 cookie_not_configured", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "nocookie",
      path_id: "p3",
    });
    await clear115Cookies(e);

    const res = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:x" }),
      },
      e
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("cookie_not_configured");
  });

  it("invalid stored cookie → 503 cookie_invalid", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "badcookie",
      path_id: "p-bad",
    });
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("ac=space")) {
        return new Response(JSON.stringify({ state: false }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("not mocked", { status: 500 });
    }) as typeof fetch;

    const res = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: "magnet:?xt=urn:btih:x" }),
      },
      e
    );
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("cookie_invalid");
  });

  it("token rotate invalidates previous bearer", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { id, token: oldToken } = await createUserWithToken(e, cookie, {
      name: "rotate-user",
      path_id: "p-rot",
    });

    const okBefore = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${oldToken}` } },
      e
    );
    expect(okBefore.status).toBe(200);

    const rotateRes = await app.request(
      `/admin/api/users/${id}/token`,
      {
        method: "POST",
        headers: { Cookie: `admin_session=${cookie}` },
      },
      e
    );
    expect(rotateRes.status).toBe(200);
    const { token: newToken } = (await rotateRes.json()) as { token: string };
    expect(newToken).toBeTruthy();
    expect(newToken).not.toBe(oldToken);

    const stale = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${oldToken}` } },
      e
    );
    expect(stale.status).toBe(401);

    const fresh = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${newToken}` } },
      e
    );
    expect(fresh.status).toBe(200);
  });

  it("two users may share path_id; third uses a different CID", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);

    const a = await createUserWithToken(e, cookie, {
      name: "share-a",
      path_id: "shared-cid",
    });
    const b = await createUserWithToken(e, cookie, {
      name: "share-b",
      path_id: "shared-cid",
    });
    const c = await createUserWithToken(e, cookie, {
      name: "other",
      path_id: "other-cid",
    });

    const meA = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${a.token}` } },
      e
    );
    const meB = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${b.token}` } },
      e
    );
    const meC = await app.request(
      "/api/v1/me",
      { headers: { Authorization: `Bearer ${c.token}` } },
      e
    );
    expect(meA.status).toBe(200);
    expect(meB.status).toBe(200);
    expect(meC.status).toBe(200);
    expect(((await meA.json()) as { path_id: string }).path_id).toBe(
      "shared-cid"
    );
    expect(((await meB.json()) as { path_id: string }).path_id).toBe(
      "shared-cid"
    );
    expect(((await meC.json()) as { path_id: string }).path_id).toBe(
      "other-cid"
    );
    expect(a.token).not.toBe(b.token);
    expect(a.id).not.toBe(b.id);
  });

  it("errno 911 → 422 with verify_url", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "captcha-user",
      path_id: "p4",
    });
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    mockSpaceAndAdd(undefined, {
      state: false,
      errno: 911,
      verify_url: "https://captchaapi.115.com/?ac=security_code&type=web",
    });

    const res = await app.request(
      "/api/v1/tasks",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ url: "ed2k://|file|x|" }),
      },
      e
    );
    expect(res.status).toBe(422);
    const body = (await res.json()) as {
      error: string;
      verify_url: string;
      errno?: number;
    };
    expect(body.error).toBe("captcha_required");
    expect(body.verify_url).toContain("captchaapi.115.com");
    expect(body.errno).toBe(911);
  });

  it("POST /api/v1/tasks/torrent converts file and forces path_id", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const cookie = await sessionCookie(e);
    const { token } = await createUserWithToken(e, cookie, {
      name: "torrent-user",
      path_id: "torrent-cid",
    });
    await save115Cookies(e, {
      UID: "1234567_D1_100",
      CID: "cid",
      SEID: "seid",
    });

    mockSpaceAndAdd((body) => {
      expect(body).toContain("wp_path_id=torrent-cid");
      expect(decodeURIComponent(body)).toContain(EXPECTED_MAGNET);
    });

    const binary = Uint8Array.from(atob(TORRENT_B64), (c) => c.charCodeAt(0));
    const form = new FormData();
    form.append(
      "file",
      new File([binary], "test.torrent", {
        type: "application/x-bittorrent",
      })
    );

    const res = await app.request(
      "/api/v1/tasks/torrent",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      },
      e
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("invalid bearer → 401", async () => {
    const e = testEnv();
    await setupAdmin(e);
    const res = await app.request(
      "/api/v1/me",
      { headers: { Authorization: "Bearer totally-invalid-token" } },
      e
    );
    expect(res.status).toBe(401);
  });
});
