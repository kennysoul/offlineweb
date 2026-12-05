import { useCallback, useEffect, useState } from "react";
import {
  api,
  cookieNavFromError,
  errMsg,
  HttpError,
  type CookieNavStatus,
  type SystemState,
} from "./api";
import {
  defaultRoute,
  pushRoute,
  readRoute,
  replaceRoute,
  routePageHome,
  type AppRoute,
  type Page,
} from "./route";
import Setup from "./pages/Setup";
import Login from "./pages/Login";
import Security from "./pages/Security";
import CookiesPage from "./pages/Cookies";
import UsersPage from "./pages/Users";
import TasksPage from "./pages/Tasks";
import HelpPage from "./pages/Help";
import UserSettings from "./pages/UserSettings";

type Role = "admin" | "user";

const ADMIN_NAV: { id: Page; label: string }[] = [
  { id: "tasks", label: "任务" },
  { id: "cookies", label: "凭证" },
  { id: "security", label: "设置" },
  { id: "help", label: "帮助" },
];

const USER_NAV: { id: Page; label: string }[] = [
  { id: "tasks", label: "任务" },
  { id: "user-settings", label: "设置" },
  { id: "help", label: "帮助" },
];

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

const CRED_ICON_SRC = "/cred-icon.png";

function ensureFaviconLink(): HTMLLinkElement {
  let link = document.querySelector(
    "link[rel='icon']"
  ) as HTMLLinkElement | null;
  if (!link) {
    link = document.createElement("link");
    link.rel = "icon";
    document.head.appendChild(link);
  }
  return link;
}

/** Same 115 Plus logo as brand mark; grayscale when credentials are not ok. */
function setCredFavicon(status: CookieNavStatus | "off") {
  const link = ensureFaviconLink();
  if (status === "ok") {
    link.type = "image/png";
    link.href = CRED_ICON_SRC;
    return;
  }
  const img = new Image();
  img.onload = () => {
    const size = 32;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      link.type = "image/png";
      link.href = CRED_ICON_SRC;
      return;
    }
    ctx.drawImage(img, 0, 0, size, size);
    const imageData = ctx.getImageData(0, 0, size, size);
    const d = imageData.data;
    for (let i = 0; i < d.length; i += 4) {
      const g = Math.round(0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!);
      d[i] = g;
      d[i + 1] = g;
      d[i + 2] = g;
    }
    ctx.putImageData(imageData, 0, 0);
    link.type = "image/png";
    link.href = canvas.toDataURL("image/png");
  };
  img.onerror = () => {
    link.type = "image/png";
    link.href = CRED_ICON_SRC;
  };
  img.src = CRED_ICON_SRC;
}

function clampRouteForRole(route: AppRoute, role: Role): AppRoute {
  const allowed = new Set(
    (role === "admin" ? ADMIN_NAV : USER_NAV).map((n) => n.id)
  );
  if (!allowed.has(route.page)) {
    return defaultRoute();
  }
  return route;
}

export default function App() {
  const [system, setSystem] = useState<SystemState | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [route, setRoute] = useState<AppRoute>(() => readRoute());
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
      const data = await api<{ ok: boolean; status?: string }>(
        "/admin/api/cookies/verify",
        { method: "POST" }
      );
      setCookieNav(data.status === "ok" || data.ok ? "ok" : "unknown");
    } catch (e) {
      setCookieNav(cookieNavFromError(e));
    }
  }, []);

  const probeSession = useCallback(async (): Promise<Role | null> => {
    try {
      await api("/admin/api/users");
      setRole("admin");
      return "admin";
    } catch (e) {
      if (e instanceof HttpError && e.status !== 401) {
        setRole("admin");
        return "admin";
      }
    }
    try {
      await api("/user/api/me");
      setRole("user");
      return "user";
    } catch {
      setRole(null);
      return null;
    }
  }, []);

  const syncRouteFromHash = useCallback(() => {
    setRoute((prev) => {
      const next = readRoute();
      // Keep role clamp when logged in — applied in render via clampRouteForRole.
      return next.page === prev.page &&
        next.users.mode === prev.users.mode &&
        (next.users.mode !== "edit" ||
          prev.users.mode !== "edit" ||
          next.users.userId === prev.users.userId)
        ? { ...next }
        : next;
    });
  }, []);

  useEffect(() => {
    const onHash = () => syncRouteFromHash();
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [syncRouteFromHash]);

  const boot = useCallback(async () => {
    setLoading(true);
    setBootError("");
    try {
      const state = await refreshState();
      if (state.state === "ACTIVE") {
        const r = await probeSession();
        if (r === "admin") {
          await checkCookieValidity();
        } else {
          setCookieNav("unknown");
        }
        if (r) {
          const current = clampRouteForRole(readRoute(), r);
          replaceRoute(current);
          setRoute(current);
        }
      } else {
        setRole(null);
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

  useEffect(() => {
    if (role === "admin") {
      setCredFavicon(cookieNav);
    } else {
      setCredFavicon("off");
    }
  }, [role, cookieNav]);

  async function logout() {
    try {
      await api("/admin/api/logout", { method: "POST" });
    } catch {
      // ignore
    }
    setRole(null);
    setCookieNav("unknown");
    replaceRoute(defaultRoute());
  }

  function goTab(page: Page) {
    // Always jump to that tab's home (e.g. users list), even if already on users/edit.
    pushRoute(routePageHome(page));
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

  if (!role) {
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

  const active = clampRouteForRole(route, role);
  const page = active.page;
  const nav = role === "admin" ? ADMIN_NAV : USER_NAV;

  return (
    <div className="layout">
      <header className="topbar">
        <div className="topbar-text">
          <h1 className="brand-title">
            离线任务管理
            {role === "admin" ? (
              <span
                className={
                  cookieNav === "ok" ? "brand-globe ok" : "brand-globe bad"
                }
                title={
                  cookieNav === "ok"
                    ? "凭证有效"
                    : cookieNav === "bad"
                      ? "凭证失效"
                      : "凭证状态未知"
                }
                aria-label={
                  cookieNav === "ok"
                    ? "凭证有效"
                    : cookieNav === "bad"
                      ? "凭证失效"
                      : "凭证状态未知"
                }
              >
                <img src={CRED_ICON_SRC} alt="" className="brand-cred-img" />
              </span>
            ) : null}
          </h1>
          <p className="muted topbar-sub">
            {role === "admin" ? "管理员" : "用户"} session
          </p>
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
        {nav.map((item) => (
          <button
            key={item.id}
            type="button"
            className={page === item.id ? "active" : undefined}
            onClick={() => goTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </nav>
      {role === "admin" && page === "security" ? (
        <div className="stack">
          <UsersPage
            state={system}
            onStateChange={() => void refreshState()}
            usersRoute={active.users}
            onUsersRoute={(users) => pushRoute({ page: "security", users })}
          />
          {active.users.mode === "list" ? (
            <Security
              state={system}
              onStateChange={() => void refreshState()}
            />
          ) : null}
        </div>
      ) : null}
      {role === "admin" && page === "cookies" ? (
        <CookiesPage onValidityChange={setCookieNav} />
      ) : null}
      {page === "tasks" ? (
        <TasksPage
          role={role}
          onCookieValidityChange={
            role === "admin" ? setCookieNav : undefined
          }
        />
      ) : null}
      {role === "user" && page === "user-settings" ? (
        <UserSettings onChanged={() => void refreshState()} />
      ) : null}
      {page === "help" ? <HelpPage /> : null}
    </div>
  );
}
