import { Hono } from "hono";
import type { Env } from "../env";
import { torrentToMagnet } from "../lib/torrent";
import {
  requireWebSession,
  type WebSessionVariables,
} from "../middleware/web-session";
import {
  addTaskUrl,
  clearTasks,
  deleteTask,
  listTasks,
  retryTask,
  type AddResult,
  type SimpleResult,
} from "../services/lixian";

const adminTasks = new Hono<{ Bindings: Env; Variables: WebSessionVariables }>();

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

function mapSimpleResult(
  result: SimpleResult
): { status: 200 | 400 | 502 | 503; body: Record<string, unknown> } {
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
  return {
    status: 400,
    body: { error: result.message ?? "operation_failed" },
  };
}

function pathOptsFromBody(body: {
  path_id?: unknown;
  wp_path_id?: unknown;
  savepath?: unknown;
}): { wp_path_id?: string; savepath?: string } {
  const wp =
    (typeof body.wp_path_id === "string" && body.wp_path_id.trim()) ||
    (typeof body.path_id === "string" && body.path_id.trim()) ||
    undefined;
  const savepath =
    typeof body.savepath === "string" && body.savepath.trim()
      ? body.savepath.trim()
      : undefined;
  const out: { wp_path_id?: string; savepath?: string } = {};
  if (wp) out.wp_path_id = wp;
  if (savepath) out.savepath = savepath;
  return out;
}

function pathOptsFromForm(form: FormData): {
  wp_path_id?: string;
  savepath?: string;
} {
  const wpRaw = form.get("wp_path_id") ?? form.get("path_id");
  const saveRaw = form.get("savepath");
  const wp =
    typeof wpRaw === "string" && wpRaw.trim() ? wpRaw.trim() : undefined;
  const savepath =
    typeof saveRaw === "string" && saveRaw.trim()
      ? saveRaw.trim()
      : undefined;
  const out: { wp_path_id?: string; savepath?: string } = {};
  if (wp) out.wp_path_id = wp;
  if (savepath) out.savepath = savepath;
  return out;
}

/** Save-dir CID from a 115 task_lists row. */
function taskSavePathId(task: unknown): string {
  if (!task || typeof task !== "object") return "";
  const row = task as Record<string, unknown>;
  const raw = row.wp_path_id ?? row.dir_id;
  if (typeof raw === "string") return raw.trim();
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  return "";
}

/** Regular users only see tasks saved under their bound path_id. */
function taskMatchesUserPath(task: unknown, pathId: string): boolean {
  const taskPath = taskSavePathId(task);
  const want = pathId.trim();
  if (want) return taskPath === want;
  // Empty path_id → default「云下载」; match empty/0 only (shared-default caveat).
  return taskPath === "" || taskPath === "0";
}

adminTasks.get("/admin/api/tasks", requireWebSession, async (c) => {
  const page = Number(c.req.query("page") ?? "1");
  const limit = Number(c.req.query("limit") ?? "50");
  const status = Number(c.req.query("status") ?? "0");
  const result = await listTasks(c.env, {
    page: Number.isFinite(page) && page > 0 ? page : 1,
    limit: Number.isFinite(limit) && limit > 0 ? limit : 50,
    status: Number.isFinite(status) ? status : 0,
  });
  if (!result.ok) {
    const mapped = mapSimpleResult(result);
    return c.json(mapped.body, mapped.status);
  }
  const session = c.get("webSession");
  let tasks = result.tasks ?? [];
  let total = result.total ?? 0;
  if (session.role === "user") {
    tasks = tasks.filter((t) => taskMatchesUserPath(t, session.pathId));
    total = tasks.length;
  }
  return c.json({
    ok: true,
    tasks,
    total,
  });
});

adminTasks.post("/admin/api/tasks", requireWebSession, async (c) => {
  let body: {
    url?: string;
    path_id?: string;
    wp_path_id?: string;
    savepath?: string;
  };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "invalid_json" }, 400);
  }
  const url = typeof body.url === "string" ? body.url.trim() : "";
  if (!url) {
    return c.json({ error: "url_required" }, 400);
  }

  const session = c.get("webSession");
  const pathOpts =
    session.role === "user"
      ? session.pathId
        ? { wp_path_id: session.pathId }
        : {}
      : pathOptsFromBody(body);

  const result = await addTaskUrl(c.env, {
    url,
    ...pathOpts,
  });
  const mapped = mapAddResult(result);
  return c.json(mapped.body, mapped.status);
});

adminTasks.post("/admin/api/tasks/torrent", requireWebSession, async (c) => {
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

  let magnet: string;
  try {
    magnet = await torrentToMagnet(await file.arrayBuffer());
  } catch {
    return c.json({ error: "invalid_torrent" }, 400);
  }

  const session = c.get("webSession");
  const pathOpts =
    session.role === "user"
      ? session.pathId
        ? { wp_path_id: session.pathId }
        : {}
      : pathOptsFromForm(form);

  const result = await addTaskUrl(c.env, {
    url: magnet,
    ...pathOpts,
  });
  const mapped = mapAddResult(result);
  return c.json(mapped.body, mapped.status);
});

adminTasks.post("/admin/api/tasks/:hash/retry", requireWebSession, async (c) => {
  const hash = c.req.param("hash")?.trim() ?? "";
  if (!hash) {
    return c.json({ error: "hash_required" }, 400);
  }
  const mapped = mapSimpleResult(await retryTask(c.env, hash));
  return c.json(mapped.body, mapped.status);
});

adminTasks.delete("/admin/api/tasks/:hash", requireWebSession, async (c) => {
  const hash = c.req.param("hash")?.trim() ?? "";
  if (!hash) {
    return c.json({ error: "hash_required" }, 400);
  }
  const mapped = mapSimpleResult(await deleteTask(c.env, hash));
  return c.json(mapped.body, mapped.status);
});

adminTasks.post("/admin/api/tasks/clear", requireWebSession, async (c) => {
  // Only admins may clear the full offline list.
  if (c.get("webSession").role !== "admin") {
    return c.json({ error: "forbidden" }, 403);
  }
  let flag = 0;
  try {
    const body = await c.req.json();
    if (typeof body?.flag === "number" && Number.isFinite(body.flag)) {
      flag = body.flag;
    }
  } catch {
    // empty / non-JSON body → default flag 0
  }
  const mapped = mapSimpleResult(await clearTasks(c.env, flag));
  return c.json(mapped.body, mapped.status);
});

export default adminTasks;
