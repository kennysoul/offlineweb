import { useCallback, useEffect, useState } from "react";
import {
  api,
  cookieNavFromError,
  errMsg,
  type CookieNavStatus,
} from "../api";
import SubmitPage from "./Submit";

type Props = {
  role?: "admin" | "user";
  onCookieValidityChange?: (status: CookieNavStatus) => void;
};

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
 * UI filter keys. List API status enum:
 * all=0, wait=1, downloading=2, finished=3, failed=4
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

/**
 * Per-task status from 115 task_lists (same as 115 Plus Evo):
 * 0=等待中, 1=下载中, 2=已完成, 4=找资源, -1=失败.
 * Fresh -1 without errmsg is often still settling — show 处理中 briefly.
 */
function normalizeTaskStatus(task: Task): {
  key: "finished" | "downloading" | "failed" | "unknown";
  label: string;
  cls: string;
} {
  const raw = Number(task.status ?? -999);
  const percent = Number(task.percentDone ?? task.percent ?? task.progress ?? 0);
  const err = String(task.errmsg ?? task.error_msg ?? "").trim();
  const addRaw = Number(task.add_time ?? task.addtime ?? 0);
  const addSec = addRaw > 1e12 ? addRaw / 1000 : addRaw;
  const ageSec = addSec > 0 ? Date.now() / 1000 - addSec : Number.POSITIVE_INFINITY;

  if (raw === 2 || percent >= 100) {
    return { key: "finished", label: "已完成", cls: "task-status-finished" };
  }
  if (raw === -1) {
    // Brand-new rows sometimes flip -1 before real progress starts.
    if (!err && ageSec < 90) {
      return {
        key: "downloading",
        label: "处理中",
        cls: "task-status-downloading",
      };
    }
    return {
      key: "failed",
      label: err ? `失败（${err}）` : "失败",
      cls: "task-status-failed",
    };
  }
  if (raw === 0) {
    return { key: "downloading", label: "等待中", cls: "task-status-downloading" };
  }
  if (raw === 4) {
    return {
      key: "downloading",
      label: "找资源中",
      cls: "task-status-downloading",
    };
  }
  if (raw === 1 || percent > 0) {
    const pct = percent > 0 ? ` ${percent}%` : "";
    return {
      key: "downloading",
      label: `下载中${pct}`,
      cls: "task-status-downloading",
    };
  }
  return { key: "unknown", label: "未知", cls: "task-status-unknown" };
}

export default function TasksPage({
  role = "admin",
  onCookieValidityChange,
}: Props) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<(typeof STATUS_TABS)[number]["key"]>("all");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (
      nextPage = page,
      nextFilter: (typeof STATUS_TABS)[number]["key"] = filter
    ) => {
      setBusy(true);
      setError("");
      try {
        const tab =
          STATUS_TABS.find((t) => t.key === nextFilter) ?? STATUS_TABS[0];
        const qs = new URLSearchParams({
          page: String(nextPage),
          limit: "50",
          status: String(tab.apiStatus),
        });
        const data = await api<{ tasks: Task[]; total: number }>(
          `/admin/api/tasks?${qs}`
        );
        const list = data.tasks ?? [];
        const filtered =
          nextFilter === "all"
            ? list
            : list.filter((t) => normalizeTaskStatus(t).key === nextFilter);
        setTasks(filtered);
        setTotal(data.total ?? filtered.length);
        onCookieValidityChange?.("ok");
      } catch (err) {
        setError(errMsg(err));
        onCookieValidityChange?.(cookieNavFromError(err));
      } finally {
        setBusy(false);
      }
    },
    [filter, onCookieValidityChange, page]
  );
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function refreshAfterSubmit() {
    setFilter("all");
    setPage(1);
    void load(1, "all");
    // 115 status often settles a moment after add_task_url returns ok.
    window.setTimeout(() => void load(1, "all"), 1500);
    window.setTimeout(() => void load(1, "all"), 4000);
  }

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
    <div className="stack tasks-page">
      <SubmitPage
        role={role}
        onSubmitted={refreshAfterSubmit}
      />

      <section className="panel tasks-list-panel">
        <div className="panel-head tasks-list-head">
          <div>
            <h2>任务列表</h2>
            <p className="muted tasks-meta">
              共 {total} 条 · 第 {page} 页
            </p>
          </div>
          <div className="toolbar-actions">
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
            {role === "admin" ? (
              <button
                type="button"
                className="danger"
                disabled={busy}
                onClick={() => void clearAll()}
              >
                清空
              </button>
            ) : null}
          </div>
        </div>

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

        {tasks.length === 0 ? (
          <p className="muted tasks-empty">暂无任务（或 Cookie 未配置）</p>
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
                        <span
                          className={st.cls}
                          title={`status=${String(t.status ?? "")}${
                            t.errmsg || t.error_msg
                              ? ` ${String(t.errmsg ?? t.error_msg)}`
                              : ""
                          }`}
                        >
                          {st.label}
                        </span>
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

        <div className="row tasks-pager">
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
