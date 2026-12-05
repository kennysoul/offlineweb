import { useEffect, useState } from "react";
import { api, errMsg } from "../api";

type Task = {
  info_hash?: string;
  name?: string;
  status?: number | string;
  size?: number;
  percentDone?: number;
  percent?: number;
  progress?: number;
  errmsg?: string;
  error_msg?: string;
  [k: string]: unknown;
};

/**
 * UI filter keys. 115 task_lists uses a different status enum than task.status:
 * all=0, wait=1, downloading=2, finished=3, failed=4 (see 115 plus modules/tasks.js).
 */
const STATUS_TABS: {
  key: "all" | "downloading" | "finished" | "failed";
  label: string;
  apiStatus: number;
}[] = [
  { key: "all", label: "全部", apiStatus: 0 },
  { key: "downloading", label: "进行中", apiStatus: 2 },
  { key: "finished", label: "已完成", apiStatus: 3 },
  { key: "failed", label: "失败", apiStatus: 4 },
];

/** Same mapping as 115 plus popup.js normalizeTaskStatus (task.status field). */
function normalizeTaskStatus(task: Task): {
  key: "finished" | "downloading" | "failed" | "unknown";
  label: string;
  cls: string;
} {
  const raw = Number(task.status ?? task.state ?? -999);
  const percent = Number(task.percent ?? task.progress ?? task.percentDone ?? 0);
  const hasError = Boolean(
    task.errmsg || task.error_msg || task.fail_code || task.failed_code
  );

  if (raw === 2) {
    return { key: "finished", label: "已完成", cls: "task-status-finished" };
  }
  if (raw === 1) {
    const pct = percent > 0 ? ` ${percent}%` : "";
    return {
      key: "downloading",
      label: `下载中${pct}`,
      cls: "task-status-downloading",
    };
  }
  if (raw === -1 || raw === 0 || hasError) {
    return { key: "failed", label: "失败", cls: "task-status-failed" };
  }
  if (percent >= 100) {
    return { key: "finished", label: "已完成", cls: "task-status-finished" };
  }
  if (percent > 0) {
    return {
      key: "downloading",
      label: `下载中 ${percent}%`,
      cls: "task-status-downloading",
    };
  }
  return { key: "unknown", label: "未知", cls: "task-status-unknown" };
}

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<(typeof STATUS_TABS)[number]["key"]>("all");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load(
    nextPage = page,
    nextFilter: (typeof STATUS_TABS)[number]["key"] = filter
  ) {
    setBusy(true);
    setError("");
    try {
      // task_lists status enum: 0=all 2=downloading 3=finished 4=failed
      const tab = STATUS_TABS.find((t) => t.key === nextFilter) ?? STATUS_TABS[0];
      const qs = new URLSearchParams({
        page: String(nextPage),
        limit: "50",
        status: String(tab.apiStatus),
      });
      const data = await api<{ tasks: Task[]; total: number }>(
        `/admin/api/tasks?${qs}`
      );
      const list = data.tasks ?? [];
      // Extra client filter in case 115 ignores/mismatches the list status param.
      const filtered =
        nextFilter === "all"
          ? list
          : list.filter((t) => normalizeTaskStatus(t).key === nextFilter);
      setTasks(filtered);
      setTotal(data.total ?? filtered.length);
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
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div className="status-tabs" role="tablist" aria-label="状态过滤">
            {STATUS_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={filter === tab.key}
                className={filter === tab.key ? "active" : undefined}
                disabled={busy}
                onClick={() => {
                  setFilter(tab.key);
                  setPage(1);
                  void load(1, tab.key);
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setPage(1);
                void load(1, filter);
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
        </div>
        <p className="muted">
          共 {total} 条 · 第 {page} 页
        </p>
        {tasks.length === 0 ? (
          <p className="muted">暂无任务（或 Cookie 未配置）</p>
        ) : (
          <div className="table-scroll">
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
                  const st = normalizeTaskStatus(t);
                  return (
                    <tr key={hash || i}>
                      <td>{String(t.name ?? t.file_name ?? "—")}</td>
                      <td>
                        <span className={st.cls}>{st.label}</span>
                      </td>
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
          </div>
        )}
        <div className="row">
          <button
            type="button"
            className="secondary"
            disabled={busy || page <= 1}
            onClick={() => {
              const p = page - 1;
              setPage(p);
              void load(p, filter);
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
              void load(p, filter);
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
