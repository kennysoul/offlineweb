import { useEffect, useState } from "react";
import { api, errMsg } from "../api";

type Task = {
  info_hash?: string;
  name?: string;
  status?: number | string;
  size?: number;
  percentDone?: number;
  [k: string]: unknown;
};

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState("0");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(nextPage = page, nextStatus = status) {
    setBusy(true);
    setError("");
    try {
      const qs = new URLSearchParams({
        page: String(nextPage),
        limit: "50",
        status: nextStatus,
      });
      const data = await api<{ tasks: Task[]; total: number }>(
        `/admin/api/tasks?${qs}`
      );
      setTasks(data.tasks ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function retry(hash: string) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api(`/admin/api/tasks/${encodeURIComponent(hash)}/retry`, {
        method: "POST",
      });
      setMsg("已请求重试");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(hash: string) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api(`/admin/api/tasks/${encodeURIComponent(hash)}`, {
        method: "DELETE",
      });
      setMsg("已删除");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function clearAll() {
    if (!window.confirm("确认清空任务列表？")) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/tasks/clear", {
        method: "POST",
        body: JSON.stringify({ flag: 0 }),
      });
      setMsg("已清空");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>离线任务</h2>
        <div className="row">
          <label style={{ marginBottom: 0, minWidth: 160 }}>
            状态过滤
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
            >
              <option value="0">全部 / 默认</option>
              <option value="1">进行中</option>
              <option value="2">已完成</option>
              <option value="-1">失败</option>
            </select>
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setPage(1);
              void load(1, status);
            }}
          >
            刷新
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => void clearAll()}
          >
            清空
          </button>
        </div>
        <p className="muted">
          共 {total} 条 · 第 {page} 页
        </p>
        {tasks.length === 0 ? (
          <p className="muted">暂无任务（或 Cookie 未配置）</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>名称</th>
                <th>状态</th>
                <th>Hash</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((t, i) => {
                const hash = String(t.info_hash ?? t.hash ?? "");
                return (
                  <tr key={hash || i}>
                    <td>{String(t.name ?? t.file_name ?? "—")}</td>
                    <td>{String(t.status ?? "—")}</td>
                    <td>
                      <code>{hash ? `${hash.slice(0, 10)}…` : "—"}</code>
                    </td>
                    <td>
                      <div className="row">
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy || !hash}
                          onClick={() => void retry(hash)}
                        >
                          重试
                        </button>
                        <button
                          type="button"
                          className="danger"
                          disabled={busy || !hash}
                          onClick={() => void remove(hash)}
                        >
                          删除
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={busy || page <= 1}
            onClick={() => {
              const p = page - 1;
              setPage(p);
              void load(p, status);
            }}
          >
            上一页
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || tasks.length === 0}
            onClick={() => {
              const p = page + 1;
              setPage(p);
              void load(p, status);
            }}
          >
            下一页
          </button>
        </div>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
