import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

type ApiUser = {
  id: string;
  name: string;
  path_id: string;
  path_alias: string;
  enabled: boolean;
};

type Props = {
  role?: "admin" | "user";
  onSubmitted?: () => void;
};

function pathLabel(u: ApiUser): string {
  const alias = (u.path_alias || "").trim();
  const path = u.path_id || "云下载";
  return `${alias || u.name}（${path}）`;
}

export default function SubmitPage({ role = "admin", onSubmitted }: Props) {
  const [urlText, setUrlText] = useState("");
  const [pathId, setPathId] = useState("");
  const [users, setUsers] = useState<ApiUser[]>([]);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const torrentInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (role !== "admin") return;
    void api<{ users: ApiUser[] }>("/admin/api/users")
      .then((data) => setUsers((data.users ?? []).filter((u) => u.enabled)))
      .catch(() => setUsers([]));
  }, [role]);

  async function pasteFromClipboard() {
    setError("");
    setMsg("");
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setError("剪贴板为空");
        return;
      }
      setUrlText((prev) => {
        const cur = prev.trimEnd();
        return cur ? `${cur}\n${text}` : text;
      });
      setMsg("已从剪贴板粘贴");
    } catch {
      setError("无法读取剪贴板，请长按文本框手动粘贴");
    }
  }

  async function submitUrl(e?: FormEvent) {
    e?.preventDefault();
    const urls = urlText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setError("请至少填写一条链接");
      return;
    }

    setBusy(true);
    setError("");
    setMsg("");
    let ok = 0;
    const failures: string[] = [];
    try {
      for (const url of urls) {
        const body: Record<string, string> = { url };
        if (pathId.trim()) body.path_id = pathId.trim();
        try {
          await api("/admin/api/tasks", {
            method: "POST",
            body: JSON.stringify(body),
          });
          ok += 1;
        } catch (err) {
          failures.push(`${url}: ${errMsg(err)}`);
        }
      }
      if (ok > 0) {
        setMsg(`已提交 ${ok}/${urls.length} 条`);
        if (failures.length === 0) setUrlText("");
        onSubmitted?.();
      }
      if (failures.length > 0) {
        setError(failures.join("\n"));
      }
    } finally {
      setBusy(false);
    }
  }

  async function onTorrentPicked(file: File | null) {
    if (!file) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      if (pathId.trim()) form.append("path_id", pathId.trim());
      await api("/admin/api/tasks/torrent", { method: "POST", body: form });
      setMsg(`种子已提交：${file.name}`);
      onSubmitted?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
      if (torrentInputRef.current) torrentInputRef.current.value = "";
    }
  }

  return (
    <>
      <section className="panel submit-panel">
        <button
          type="button"
          className="paste-heading"
          disabled={busy}
          onClick={() => void pasteFromClipboard()}
        >
          粘贴
        </button>
        <form
          className="stack"
          onSubmit={(e) => {
            void submitUrl(e);
          }}
        >
          <textarea
            className="url-batch"
            value={urlText}
            onChange={(e) => setUrlText(e.target.value)}
            placeholder="输入磁力链接或 HTTP 链接（每行一条，可批量）"
            aria-label="链接"
          />

          {role === "admin" ? (
            <div className="path-select-row">
              <span className="path-select-label">下载路径</span>
              <select
                className="path-select"
                value={pathId}
                onChange={(e) => setPathId(e.target.value)}
                aria-label="下载路径"
              >
                <option value="">默认（云下载）</option>
                {users
                  .filter((u) => u.path_id.trim() !== "")
                  .map((u) => (
                    <option key={u.id} value={u.path_id}>
                      {pathLabel(u)}
                    </option>
                  ))}
              </select>
            </div>
          ) : (
            <p className="muted">下载路径：按账号绑定目录强制写入</p>
          )}

          <div className="submit-actions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => torrentInputRef.current?.click()}
            >
              上传种子
            </button>
            <button type="submit" disabled={busy}>
              发到云下载
            </button>
          </div>

          <input
            ref={torrentInputRef}
            type="file"
            accept=".torrent,application/x-bittorrent"
            hidden
            onChange={(e) => {
              void onTorrentPicked(e.target.files?.[0] ?? null);
            }}
          />
        </form>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </>
  );
}
