/**
 * User-supplied folder under a bound CID (115 `savepath` / evo「二级路径」).
 * Accepts `path` or `savepath`. Relative only — no `/` root, no `..`.
 */
export function parseUserSavepath(
  raw: unknown
): { ok: true; savepath?: string } | { ok: false; error: "invalid_savepath" } {
  if (raw === undefined || raw === null) return { ok: true };
  if (typeof raw !== "string") return { ok: false, error: "invalid_savepath" };
  const s = raw.trim();
  if (!s) return { ok: true };
  if (s.startsWith("/") || s.startsWith("\\")) {
    return { ok: false, error: "invalid_savepath" };
  }
  const parts = s.split(/[/\\]/);
  if (parts.some((p) => p === "" || p === "." || p === "..")) {
    return { ok: false, error: "invalid_savepath" };
  }
  return { ok: true, savepath: s };
}

/** Pick `path` or `savepath` from a JSON body / loose record. */
export function savepathFromRecord(body: Record<string, unknown>): unknown {
  if ("path" in body) return body.path;
  if ("savepath" in body) return body.savepath;
  return undefined;
}

/** Pick `path` or `savepath` from multipart form. */
export function savepathFromForm(form: FormData): unknown {
  const a = form.get("path");
  if (a !== null) return a;
  return form.get("savepath");
}
