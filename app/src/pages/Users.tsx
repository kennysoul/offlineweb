import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";
import { EditIcon } from "../components/AuthIcons";
import UserAuthBar from "../components/UserAuthBar";
import {
  buildFilledOfflineSkillMd,
  downloadTextFile,
} from "../lib/offline-skill";
import { replaceRoute, type UsersSub } from "../route";

type User = {
  id: string;
  name: string;
  role: "admin" | "user";
  path_id: string;
  path_alias: string;
  enabled: boolean;
  web_login_enabled: boolean;
  password_login_enabled: boolean;
  has_password: boolean;
  passkey_count: number;
  oidc_bound: boolean;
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
  const [showEditPassword, setShowEditPassword] = useState(false);
  const [webLogin, setWebLogin] = useState(false);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api<{ users: User[] }>("/admin/api/users");
    const list = data.users ?? [];
    setUsers(list);
    return list;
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
    setShowEditPassword(false);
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

  async function refreshUsersKeepEdit() {
    const list = await load();
    onStateChange();
    if (view.mode === "edit") {
      const updated = list.find((u) => u.id === view.user.id);
      if (updated) setView({ mode: "edit", user: updated });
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
      const created = await api<{ id: string; token: string }>(
        "/admin/api/users",
        {
          method: "POST",
          body: JSON.stringify(body),
        }
      );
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
    const nextPassword = password.trim();
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${editingId}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          path_id: pathId,
          path_alias: pathAlias,
        }),
      });
      if (nextPassword) {
        await api(`/admin/api/users/${editingId}/password`, {
          method: "POST",
          body: JSON.stringify({ password: nextPassword }),
        });
        setPassword("");
        setShowEditPassword(false);
      }
      setMsg(nextPassword ? "已保存（含新密码）" : "已保存");
      await refreshUsersKeepEdit();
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
      setMsg(user.enabled ? "已停用" : "已启用");
      await refreshUsersKeepEdit();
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

  function downloadFilledSkill() {
    if (!token) {
      setError("尚未生成 API Token");
      return;
    }
    clearFlash();
    const md = buildFilledOfflineSkillMd({
      origin: window.location.origin,
      token,
    });
    downloadTextFile("offline-task-SKILL.md", md);
    setMsg("已下载完整 Skill（含网址与 Token，请勿外传）");
  }

  const passwordHints = (
    <p className="muted hint-tight">
      密码 ≥8 位，须含大小写字母、数字与特殊字符。仅开通 Web 登录的用户需要密码。
    </p>
  );

  function UserBadges({ u }: { u: User }) {
    return (
      <div className="user-badges">
        <span
          className={`badge ${u.role === "admin" ? "badge-admin" : "badge-user"}`}
        >
          {u.role === "admin" ? "管理员" : "普通"}
        </span>
        <span className={`badge ${u.enabled ? "badge-ok" : "badge-off"}`}>
          {u.enabled ? "启用" : "停用"}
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
          <form
            className="stack stack-tight form-narrow"
            onSubmit={(e) => void createUser(e)}
          >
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
              <p className="muted hint-tight">
                未开 Web 登录：仅 API Token，无需密码。
              </p>
            )}
            <button type="submit" className="btn-compact" disabled={busy}>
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

          <div className="user-edit-sections">
            <div className="user-edit-block">
              <h3 className="user-edit-block-title">账号 / CID</h3>
              <form
                className="stack stack-tight"
                onSubmit={(e) => void saveEdit(e)}
              >
                <div className="user-edit-fields">
                  <label>
                    用户名
                    <input
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    新密码（留空不改）
                    <div className="secret-input-wrap">
                      <input
                        name="user_new_password"
                        type={showEditPassword ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="输入新密码后随保存一并更新"
                        autoComplete="new-password"
                        data-1p-ignore
                        data-lpignore="true"
                        data-bwignore
                        spellCheck={false}
                      />
                      <button
                        type="button"
                        className="secret-toggle"
                        aria-label={
                          showEditPassword ? "隐藏密码" : "显示密码"
                        }
                        title={showEditPassword ? "隐藏" : "显示"}
                        disabled={busy}
                        onClick={() => setShowEditPassword((v) => !v)}
                      >
                        {showEditPassword ? (
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 9.3 3.1 11 7-.5 1.2-1.3 2.4-2.3 3.4M6.1 6.1C4.2 7.4 2.8 9.1 2 12c1.7 3.9 6 7 11 7 1.4 0 2.7-.3 3.9-.8"
                            />
                          </svg>
                        ) : (
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"
                            />
                            <circle
                              cx="12"
                              cy="12"
                              r="3"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                            />
                          </svg>
                        )}
                      </button>
                    </div>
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
                </div>
                <div className="row">
                  <button
                    type="submit"
                    className="btn-compact"
                    disabled={busy}
                  >
                    保存
                  </button>
                </div>
              </form>
            </div>

            <div className="user-edit-block">
              <h3 className="user-edit-block-title">API Token</h3>
              <div className="token-box token-box-compact">
                <code>{token || (busy ? "加载中…" : "尚未生成")}</code>
              </div>
              <div className="row">
                <button
                  type="button"
                  className="secondary btn-compact"
                  disabled={busy || !token}
                  onClick={() => downloadFilledSkill()}
                >
                  下载 Skill
                </button>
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

            <div className="user-edit-block">
              <h3 className="user-edit-block-title">登录方式</h3>
              <UserAuthBar
                user={u}
                state={state}
                busy={busy}
                variant="manage"
                accountActions={
                  u.role === "user" ? (
                    <>
                      <button
                        type="button"
                        className="secondary btn-compact"
                        disabled={busy}
                        onClick={() => void toggleEnabled(u)}
                      >
                        {u.enabled ? "停用账号" : "启用账号"}
                      </button>
                      <button
                        type="button"
                        className="danger btn-compact"
                        disabled={busy}
                        onClick={() => void deleteUser(u)}
                      >
                        删除账号
                      </button>
                    </>
                  ) : null
                }
                onChanged={() => refreshUsersKeepEdit()}
                onMessage={setMsg}
                onError={setError}
              />
            </div>
          </div>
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
                  <UserAuthBar
                    user={u}
                    state={state}
                    busy={busy}
                    onChanged={async () => {
                      await load();
                      onStateChange();
                    }}
                    onMessage={setMsg}
                    onError={setError}
                  />
                  <button
                    type="button"
                    className="auth-chip icon-only action"
                    aria-label="编辑"
                    title="编辑"
                    disabled={busy}
                    onClick={() => openEdit(u)}
                  >
                    <EditIcon />
                  </button>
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
