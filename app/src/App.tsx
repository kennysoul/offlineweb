import { useCallback, useEffect, useState } from "react";
import { api, errMsg, HttpError, type SystemState } from "./api";
import Setup from "./pages/Setup";
import Login from "./pages/Login";
import Security from "./pages/Security";
import CookiesPage from "./pages/Cookies";
import UsersPage from "./pages/Users";
import SubmitPage from "./pages/Submit";
import TasksPage from "./pages/Tasks";
import HelpPage from "./pages/Help";

type Page =
  | "security"
  | "cookies"
  | "users"
  | "submit"
  | "tasks"
  | "help";

const NAV: { id: Page; label: string }[] = [
  { id: "security", label: "安全" },
  { id: "cookies", label: "Cookie" },
  { id: "users", label: "API 用户" },
  { id: "submit", label: "提交" },
  { id: "tasks", label: "任务" },
  { id: "help", label: "帮助" },
];

export default function App() {
  const [system, setSystem] = useState<SystemState | null>(null);
  const [authed, setAuthed] = useState(false);
  const [page, setPage] = useState<Page>("tasks");
  const [bootError, setBootError] = useState("");
  const [loading, setLoading] = useState(true);

  const refreshState = useCallback(async () => {
    const state = await api<SystemState>("/api/system/state");
    setSystem(state);
    return state;
  }, []);

  const probeSession = useCallback(async () => {
    try {
      await api("/admin/api/users");
      setAuthed(true);
      return true;
    } catch (e) {
      if (e instanceof HttpError && e.status === 401) {
        setAuthed(false);
        return false;
      }
      // Other errors (e.g. 503) still mean we have a session cookie path;
      // treat non-401 as likely authenticated for UI purposes.
      if (e instanceof HttpError && e.status !== 401) {
        setAuthed(true);
        return true;
      }
      setAuthed(false);
      return false;
    }
  }, []);

  const boot = useCallback(async () => {
    setLoading(true);
    setBootError("");
    try {
      const state = await refreshState();
      if (state.state === "ACTIVE") {
        await probeSession();
      } else {
        setAuthed(false);
      }
    } catch (e) {
      setBootError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [probeSession, refreshState]);

  useEffect(() => {
    void boot();
  }, [boot]);

  async function logout() {
    try {
      await api("/admin/api/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setAuthed(false);
  }

  if (loading) {
    return (
      <div className="layout">
        <p className="muted">加载中…</p>
      </div>
    );
  }

  if (bootError) {
    return (
      <div className="layout">
        <div className="msg error">{bootError}</div>
        <button type="button" onClick={() => void boot()}>
          重试
        </button>
      </div>
    );
  }

  if (!system) return null;

  if (system.state === "NEEDS_SETUP") {
    return (
      <div className="layout">
        <Setup
          onDone={() => {
            void boot();
          }}
        />
      </div>
    );
  }

  if (!authed) {
    return (
      <div className="layout">
        <Login
          state={system}
          onDone={() => {
            void boot();
          }}
        />
      </div>
    );
  }

  return (
    <div className="layout">
      <header>
        <h1>offlineweb 管理</h1>
        <p className="muted">本站管理员 session · credentials: include</p>
      </header>
      <nav className="nav">
        {NAV.map((item) => (
          <button
            key={item.id}
            type="button"
            className={page === item.id ? "active" : undefined}
            onClick={() => setPage(item.id)}
          >
            {item.label}
          </button>
        ))}
        <button type="button" className="secondary" onClick={() => void logout()}>
          登出
        </button>
      </nav>
      {page === "security" ? (
        <Security state={system} onStateChange={() => void refreshState()} />
      ) : null}
      {page === "cookies" ? <CookiesPage /> : null}
      {page === "users" ? <UsersPage /> : null}
      {page === "submit" ? <SubmitPage /> : null}
      {page === "tasks" ? <TasksPage /> : null}
      {page === "help" ? <HelpPage /> : null}
    </div>
  );
}
