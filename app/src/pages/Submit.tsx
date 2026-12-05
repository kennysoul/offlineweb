import { useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

export default function SubmitPage() {
  const [url, setUrl] = useState("");
  const [pathId, setPathId] = useState("");
  const [savepath, setSavepath] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitUrl(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const body: Record<string, string> = { url };
      if (pathId.trim()) body.path_id = pathId.trim();
      if (savepath.trim()) body.savepath = savepath.trim();
      await api("/admin/api/tasks", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setMsg("链接任务已提交");
      setUrl("");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitTorrent(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("请选择种子文件");
      return;
    }
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const form = new FormData();
      form.append("file", file);
      if (pathId.trim()) form.append("path_id", pathId.trim());
      if (savepath.trim()) form.append("savepath", savepath.trim());
      await api("/admin/api/tasks/torrent", { method: "POST", body: form });
      setMsg("种子任务已提交（已转 magnet）");
      setFile(null);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>提交链接 / Magnet</h2>
        <form className="stack" onSubmit={submitUrl}>
          <label>
            URL
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="magnet:?xt=urn:btih:… 或 http(s) 链接"
              required
            />
          </label>
          <label>
            path_id 覆盖（可选）
            <input
              value={pathId}
              onChange={(e) => setPathId(e.target.value)}
              placeholder="留空则用默认云下载路径"
            />
          </label>
          <label>
            savepath 覆盖（可选）
            <input
              value={savepath}
              onChange={(e) => setSavepath(e.target.value)}
              placeholder="/Movies/…"
            />
          </label>
          <button type="submit" disabled={busy}>
            提交链接
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>提交种子</h2>
        <form className="stack" onSubmit={submitTorrent}>
          <label>
            .torrent 文件
            <input
              type="file"
              accept=".torrent,application/x-bittorrent"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </label>
          <p className="muted">路径覆盖字段与上方共用。</p>
          <button type="submit" disabled={busy}>
            提交种子
          </button>
        </form>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
