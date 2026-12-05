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
  { id: "submit", label: "提交" },
  { id: "security", label: "设置" },
  { id: "cookies", label: "Cookie" },
  { id: "users", label: "用户" },
  { id: "tasks", label: "任务" },
  { id: "help", label: "帮助" },
];

type CookieNavStatus = "ok" | "bad" | "unknown";

function LogoutIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}

export default function App() {
  const [system, setSystem] = useState<SystemState | null>(null);
  const [authed, setAuthed] = useState(false);
  const [page, setPage] = useState<Page>("submit");
  const [bootError, setBootError] = useState("");
  const [loading, setLoading] = useState(true);
  const [cookieNav, setCookieNav] = useState<CookieNavStatus>("unknown");

  const refreshState = useCallback(async () => {
    const state = await api<SystemState>("/api/system/state");
    setSystem(state);
    return state;
  }, []);

  const checkCookieValidity = useCallback(async () => {
    try {
      await api("/admin/api/cookies/verify", { method: "POST" });
      setCookieNav("ok");
    } catch (e) {
      if (e instanceof HttpError) {
        const code = e.body.error;
        if (code === "cookie_not_configured" || code === "cookie_invalid") {
          setCookieNav("bad");
          return;
        }
      }
      // Network / CSRF / other: keep neutral instead of false red.
      setCookieNav("unknown");
    }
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
        const ok = await probeSession();
        if (ok) {
          await checkCookieValidity();
        } else {
          setCookieNav("unknown");
        }
      } else {
        setAuthed(false);
        setCookieNav("unknown");
      }
    } catch (e) {
      setBootError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [checkCookieValidity, probeSession, refreshState]);

  useEffect(() => {
    void boot();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logout() {
    try {
      await api("/admin/api/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setAuthed(false);
    setCookieNav("unknown");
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
      <header className="topbar">
        <div className="topbar-text">
          <h1>offlineweb 管理</h1>
          <p className="muted topbar-sub">管理员 session</p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="登出"
          title="登出"
          onClick={() => void logout()}
        >
          <LogoutIcon />
        </button>
      </header>
      <nav className="nav" aria-label="主导航">
        {NAV.map((item) => {
          const classes = [
            page === item.id ? "active" : "",
            item.id === "cookies" && cookieNav === "ok" ? "nav-cookie-ok" : "",
            item.id === "cookies" && cookieNav === "bad" ? "nav-cookie-bad" : "",
          ]
            .filter(Boolean)
            .join(" ");
          return (
            <button
              key={item.id}
              type="button"
              className={classes || undefined}
              onClick={() => setPage(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
      {page === "security" ? (
        <Security state={system} onStateChange={() => void refreshState()} />
      ) : null}
      {page === "cookies" ? (
        <CookiesPage onValidityChange={setCookieNav} />
      ) : null}
      {page === "users" ? <UsersPage /> : null}
      {page === "submit" ? <SubmitPage /> : null}
      {page === "tasks" ? <TasksPage /> : null}
      {page === "help" ? <HelpPage /> : null}
    </div>
  );
}
