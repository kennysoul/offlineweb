import { Hono } from "hono";
import type { Env } from "../env";
import {
  parseUserSavepath,
  savepathFromForm,
  savepathFromRecord,
} from "../lib/savepath";
import { torrentToMagnet } from "../lib/torrent";
import {
  requireApiToken,
  type ApiVariables,
} from "../middleware/api-token";
import { addTaskUrl, type AddResult } from "../services/lixian";

const apiV1 = new Hono<{ Bindings: Env; Variables: ApiVariables }>();

function mapAddResult(
  result: AddResult
): { status: 200 | 400 | 422 | 502 | 503; body: Record<string, unknown> } {
  if (result.ok) {
    return { status: 200, body: { ok: true } };
  }
  if (result.message === "upstream_unavailable") {
    return { status: 502, body: { error: "upstream_unavailable" } };
  }
  if (
    result.message === "cookie_not_configured" ||
    result.message === "cookie_invalid"
  ) {
    return { status: 503, body: { error: result.message } };
  }
  if (
    result.message === "captcha_required" ||
    result.errno === 911 ||
    result.errno === 990
  ) {
    return {
      status: 422,
      body: {
        error: "captcha_required",
        verify_url: result.verify_url ?? "",
        errno: result.errno ?? 911,
      },
    };
  }
  return {
    status: 400,
    body: {
      error: result.message ?? "add_task_failed",
      ...(result.errno !== undefined ? { errno: result.errno } : {}),
    },
  };
}

/**
 * Bound CID is fixed; optional relative `path`/`savepath` → CID/<folder>.
 * Client path_id / wp_path_id / absolute savepath are never honored.
 */
function boundPathOpts(
  pathId: string,
  saveRaw: unknown
):
  | { ok: true; opts: { wp_path_id?: string; savepath?: string } }
  | { ok: false; error: string } {
  const parsed = parseUserSavepath(saveRaw);
  if (!parsed.ok) return parsed;
  if (parsed.savepath && !pathId) {
    return { ok: false, error: "savepath_requires_path_id" };
  }
  const opts: { wp_path_id?: string; savepath?: string } = {};
  if (pathId) opts.wp_path_id = pathId;
  if (parsed.savepath) opts.savepath = parsed.savepath;
  return { ok: true, opts };
}

apiV1.get("/api/v1/me", requireApiToken, async (c) => {
  const user = c.get("apiUser");
  return c.json({
    name: user.name,
    path_id: user.path_id,
    enabled: user.enabled === 1,
  });
});

apiV1.post("/api/v1/tasks", requireApiToken, async (c) => {
  const user = c.get("apiUser");
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!url) {
    return c.json({ error: "url_required" }, 400);
  }

  const path = boundPathOpts(user.path_id, savepathFromRecord(body));
  if (!path.ok) {
    return c.json({ error: path.error }, 400);
  }

  const result = await addTaskUrl(c.env, {
    url,
    ...path.opts,
  });
  const mapped = mapAddResult(result);
  return c.json(mapped.body, mapped.status);
});

apiV1.post("/api/v1/tasks/torrent", requireApiToken, async (c) => {
  const user = c.get("apiUser");
  let form: FormData;
  try {
    form = await c.req.formData();
  } catch {
    return c.json({ error: "invalid_multipart" }, 400);
  }
  const file = form.get("file");
  if (!(file instanceof File)) {
    return c.json({ error: "file_required" }, 400);
  }

  const path = boundPathOpts(user.path_id, savepathFromForm(form));
  if (!path.ok) {
    return c.json({ error: path.error }, 400);
  }

  let magnet: string;
  try {
    magnet = await torrentToMagnet(await file.arrayBuffer());
  } catch {
    return c.json({ error: "invalid_torrent" }, 400);
  }

  const result = await addTaskUrl(c.env, {
    url: magnet,
    ...path.opts,
  });
  const mapped = mapAddResult(result);
  return c.json(mapped.body, mapped.status);
});

export default apiV1;
