import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";
import { replaceRoute, type UsersSub } from "../route";
import AdminAccount from "./AdminAccount";

type User = {
  id: string;
  name: string;
  role: "admin" | "user";
  path_id: string;
  path_alias: string;
  enabled: boolean;
  web_login_enabled: boolean;
  has_password: boolean;
  created_at: number;
  updated_at: number;
};

type View =
  | { mode: "list" }
  | { mode: "create" }
  | { mode: "edit"; user: User };

type Props = {
  state: SystemState;
  onStateChange: () => void;
  usersRoute: UsersSub;
  onUsersRoute: (next: UsersSub) => void;
};

export default function UsersPage({
  state,
  onStateChange,
  usersRoute,
  onUsersRoute,
}: Props) {
  const [users, setUsers] = useState<User[]>([]);
  const [view, setView] = useState<View>({ mode: "list" });
  const [name, setName] = useState("");
  const [pathId, setPathId] = useState("");
  const [pathAlias, setPathAlias] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [webLogin, setWebLogin] = useState(false);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api<{ users: User[] }>("/admin/api/users");
    setUsers(data.users ?? []);
    return data.users ?? [];
  }

  function clearFlash() {
    setError("");
    setMsg("");
  }

  function resetFormFields() {
    setName("");
    setPathId("");
    setPathAlias("");
    setPassword("");
    setPassword2("");
    setWebLogin(false);
    setToken("");
  }

  async function fillEdit(user: User) {
    clearFlash();
    setName(user.name);
    setPathId(user.path_id);
    setPathAlias(user.path_alias || "");
    setPassword("");
    setPassword2("");
    setWebLogin(Boolean(user.web_login_enabled));
    setToken("");
    setView({ mode: "edit", user });
    setBusy(true);
    try {
      const data = await api<{ token: string }>(
        `/admin/api/users/${user.id}/token`
      );
      setToken(data.token);
    } catch (err) {
      if (user.role === "admin") {
        setToken("");
      } else {
        setError(errMsg(err));
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await load();
        if (cancelled) return;
        if (usersRoute.mode === "list") {
          clearFlash();
          resetFormFields();
          setView({ mode: "list" });
          return;
        }
        if (usersRoute.mode === "create") {
          clearFlash();
          resetFormFields();
          setView({ mode: "create" });
          return;
        }
        const user = list.find((u) => u.id === usersRoute.userId);
        if (!user) {
          setError("用户不存在");
          replaceRoute({ page: "security", users: { mode: "list" } });
          return;
        }
        await fillEdit(user);
      } catch (e) {
        if (!cancelled) setError(errMsg(e));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usersRoute.mode, usersRoute.mode === "edit" ? usersRoute.userId : ""]);

  function openCreate() {
    onUsersRoute({ mode: "create" });
  }

  function openEdit(user: User) {
    onUsersRoute({ mode: "edit", userId: user.id });
  }

  function backToList() {
    onUsersRoute({ mode: "list" });
  }

  async function createUser(e: FormEvent) {
    e.preventDefault();
    if (webLogin) {
      if (password !== password2) {
        setError("两次输入的密码不一致");
        return;
      }
      if (!password) {
        setError("允许 Web 登录时必须设置初始密码");
        return;
      }
    }
    setBusy(true);
    clearFlash();
    try {
      const body: Record<string, unknown> = {
        name,
        path_id: pathId,
        path_alias: pathAlias,
        web_login_enabled: webLogin,
      };
      if (webLogin && password) body.password = password;
      const created = await api<{ id: string; token: string }>("/admin/api/users", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setToken(created.token);
      setMsg("用户已创建");
      await load();
      onUsersRoute({ mode: "list" });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (view.mode !== "edit") return;
    const editingId = view.user.id;
    setBusy(true);
    clearFlash();
    try {
      const body: Record<string, unknown> = {
        name,
        path_id: pathId,
        path_alias: pathAlias,
      };
      if (view.user.role === "user") {
        body.web_login_enabled = webLogin;
      }
      await api(`/admin/api/users/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      setMsg("已保存");
      const list = await load();
      const updated = list.find((u) => u.id === editingId);
      if (updated) setView({ mode: "edit", user: updated });
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(e: FormEvent) {
    e.preventDefault();
    if (view.mode !== "edit" || view.user.role !== "user") return;
    if (!password) {
      setError("请填写新密码");
      return;
    }
    if (password !== password2) {
      setError("两次输入的密码不一致");
      return;
    }
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${view.user.id}/password`, {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setPassword2("");
      setMsg("密码已重置");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(user: User) {
    if (user.role === "admin") return;
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !user.enabled }),
      });
      await load();
      setMsg(user.enabled ? "已停用" : "已启用");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteUser(user: User) {
    if (user.role === "admin") return;
    if (!window.confirm(`确认删除用户「${user.name}」？`)) return;
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${user.id}`, { method: "DELETE" });
      setMsg("已删除");
      await load();
      if (view.mode === "edit" && view.user.id === user.id) {
        onUsersRoute({ mode: "list" });
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function generateToken(id: string) {
    setBusy(true);
    clearFlash();
    try {
      const data = await api<{ token: string }>(
        `/admin/api/users/${id}/token`,
        { method: "POST" }
      );
      setToken(data.token);
      setMsg("Token 已生成");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyToken(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMsg("Token 已复制");
    } catch {
      setError("复制失败，请手动选中复制");
    }
  }

  const passwordHints = (
    <p className="muted">
      密码 ≥8 位，须含大小写字母、数字与特殊字符。仅开通 Web 登录的用户需要密码。
    </p>
  );

  function roleLabel(u: User): string {
    return u.role === "admin" ? "管理员" : "普通";
  }

  function UserBadges({ u }: { u: User }) {
    return (
      <div className="user-badges">
        <span className={`badge ${u.role === "admin" ? "badge-admin" : "badge-user"}`}>
          {roleLabel(u)}
        </span>
        <span className={`badge ${u.enabled ? "badge-ok" : "badge-off"}`}>
          {u.enabled ? "启用" : "停用"}
        </span>
        <span className={`badge ${u.web_login_enabled ? "badge-web" : "badge-muted"}`}>
          {u.web_login_enabled ? "Web" : "无 Web"}
        </span>
      </div>
    );
  }

  if (view.mode === "create") {
    return (
      <div className="stack users-page">
        <section className="panel panel-compact">
          <div className="panel-head panel-head-tight">
            <h2>添加用户</h2>
            <button
              type="button"
              className="secondary btn-compact"
              disabled={busy}
              onClick={backToList}
            >
              返回
            </button>
          </div>
          <form className="stack stack-tight form-narrow" onSubmit={(e) => void createUser(e)}>
            <label>
              用户名
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
            <label>
              path_id（CID，可选）
              <input
                value={pathId}
                onChange={(e) => setPathId(e.target.value)}
                placeholder="留空 = 默认「云下载」"
              />
            </label>
            <label>
              别名（可选）
              <input
                value={pathAlias}
                onChange={(e) => setPathAlias(e.target.value)}
                placeholder="任务页下拉显示名，如「电影库」"
              />
            </label>
            <label className="check-row">
              <input
                type="checkbox"
                checked={webLogin}
                onChange={(e) => setWebLogin(e.target.checked)}
              />
              <span>允许 Web 登录</span>
            </label>
            {webLogin ? (
              <>
                <label>
                  初始密码（必填）
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    minLength={8}
                  />
                </label>
                <label>
                  确认密码
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    required
                    minLength={8}
                  />
                </label>
                {passwordHints}
              </>
            ) : (
              <p className="muted">未开 Web 登录：仅 API Token，无需密码。</p>
            )}
            <button type="submit" disabled={busy}>
              创建
            </button>
          </form>
        </section>
        {msg ? <div className="msg ok">{msg}</div> : null}
        {error ? <div className="msg error">{error}</div> : null}
      </div>
    );
  }

  if (view.mode === "edit") {
    const u = view.user;
    const isAdmin = u.role === "admin";
    // Use form state so enabling Web shows password UI before/after save.
    const showWebSecurity = isAdmin || webLogin;

    return (
      <div className="stack users-page">
        <section className="panel panel-compact">
          <div className="panel-head panel-head-tight">
            <div className="panel-head-title">
              <h2>编辑 · {u.name}</h2>
              <UserBadges u={u} />
            </div>
            <button
              type="button"
              className="secondary btn-compact"
              disabled={busy}
              onClick={backToList}
            >
              返回
            </button>
          </div>
          <form className="stack stack-tight form-narrow" onSubmit={(e) => void saveEdit(e)}>
            <label>
              用户名
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
              />
            </label>
            <label>
              path_id（CID，可选）
              <input
                value={pathId}
                onChange={(e) => setPathId(e.target.value)}
                placeholder="留空 = 默认「云下载」"
              />
            </label>
            <label>
              别名（可选）
              <input
                value={pathAlias}
                onChange={(e) => setPathAlias(e.target.value)}
                placeholder="任务页下拉显示名"
              />
            </label>
            {!isAdmin ? (
              <label className="check-row check-row-tight">
                <input
                  type="checkbox"
                  checked={webLogin}
                  onChange={(e) => setWebLogin(e.target.checked)}
                />
                <span>允许 Web 登录</span>
              </label>
            ) : (
              <p className="muted hint-tight">管理员始终可 Web 登录</p>
            )}
            <div className="row">
              <button type="submit" className="btn-compact" disabled={busy}>
                保存
              </button>
              {!isAdmin ? (
                <button
                  type="button"
                  className="secondary btn-compact"
                  disabled={busy}
                  onClick={() => void toggleEnabled(u)}
                >
                  {u.enabled ? "停用" : "启用"}
                </button>
              ) : null}
            </div>
          </form>

          <h3 className="section-subhead">API Token</h3>
          <div className="stack stack-tight form-narrow">
            <div className="token-box token-box-compact">
              <code>
                {token || (busy ? "加载中…" : "尚未生成")}
              </code>
            </div>
            <div className="row">
              <button
                type="button"
                className="secondary btn-compact"
                disabled={busy || !token}
                onClick={() => void copyToken(token)}
              >
                复制
              </button>
              <button
                type="button"
                className="btn-compact"
                disabled={busy}
                onClick={() => void generateToken(u.id)}
              >
                {token ? "重新生成" : "生成"}
              </button>
            </div>
          </div>

          {showWebSecurity && isAdmin ? (
            <AdminAccount state={state} onStateChange={onStateChange} />
          ) : null}

          {showWebSecurity && !isAdmin ? (
            <>
              <h3 className="section-subhead">重置密码</h3>
              <form
                className="stack stack-tight form-narrow"
                onSubmit={(e) => void resetPassword(e)}
              >
                <label>
                  新密码
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={8}
                    required
                  />
                </label>
                <label>
                  确认新密码
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    minLength={8}
                    required
                  />
                </label>
                {passwordHints}
                <button type="submit" className="btn-compact" disabled={busy}>
                  重置密码
                </button>
              </form>
            </>
          ) : null}
        </section>
        {msg ? <div className="msg ok">{msg}</div> : null}
        {error ? <div className="msg error">{error}</div> : null}
      </div>
    );
  }

  return (
    <div className="stack users-page">
      <section className="panel panel-compact">
        <div className="panel-head panel-head-tight">
          <h2>用户管理</h2>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label="添加用户"
            title="添加用户"
            disabled={busy}
            onClick={openCreate}
          >
            <span className="plus-icon" aria-hidden="true">
              +
            </span>
          </button>
        </div>

        {users.length === 0 ? (
          <p className="muted hint-tight">暂无用户，点击右上角 + 添加</p>
        ) : (
          <ul className="user-list user-list-compact">
            {users.map((u) => (
              <li key={u.id} className="user-list-row">
                <div className="user-list-main">
                  <div className="user-list-name">{u.name}</div>
                  <UserBadges u={u} />
                </div>
                <div className="user-list-actions">
                  {u.role === "user" ? (
                    <button
                      type="button"
                      className="secondary btn-compact"
                      disabled={busy}
                      onClick={() => void toggleEnabled(u)}
                    >
                      {u.enabled ? "停用" : "启用"}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="secondary btn-compact"
                    disabled={busy}
                    onClick={() => void openEdit(u)}
                  >
                    编辑
                  </button>
                  {u.role === "user" ? (
                    <button
                      type="button"
                      className="danger btn-compact"
                      disabled={busy}
                      onClick={() => void deleteUser(u)}
                    >
                      删除
                    </button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
