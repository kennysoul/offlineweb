import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

type User = {
  id: string;
  name: string;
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

export default function UsersPage() {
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

  useEffect(() => {
    void load().catch((e) => setError(errMsg(e)));
  }, []);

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

  function openCreate() {
    clearFlash();
    resetFormFields();
    setView({ mode: "create" });
  }

  async function openEdit(user: User) {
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
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function backToList() {
    clearFlash();
    resetFormFields();
    setView({ mode: "list" });
  }

  async function createUser(e: FormEvent) {
    e.preventDefault();
    if (password !== password2) {
      setError("两次输入的密码不一致");
      return;
    }
    if (webLogin && !password) {
      setError("允许 Web 登录时必须设置初始密码");
      return;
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
      if (password) body.password = password;
      const created = await api<{ id: string; token: string }>("/admin/api/users", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setToken(created.token);
      setMsg("用户已创建");
      const list = await load();
      const fresh = list.find((u) => u.id === created.id);
      if (fresh) {
        setPassword("");
        setPassword2("");
        setView({ mode: "edit", user: fresh });
        setName(fresh.name);
        setPathId(fresh.path_id);
        setPathAlias(fresh.path_alias || "");
        setWebLogin(Boolean(fresh.web_login_enabled));
      } else {
        setView({ mode: "list" });
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit(e: FormEvent) {
    e.preventDefault();
    if (view.mode !== "edit") return;
    setBusy(true);
    clearFlash();
    try {
      const updated = await api<User>(`/admin/api/users/${view.user.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          path_id: pathId,
          path_alias: pathAlias,
          web_login_enabled: webLogin,
        }),
      });
      setMsg("已保存");
      await load();
      setView({ mode: "edit", user: updated });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(e: FormEvent) {
    e.preventDefault();
    if (view.mode !== "edit") return;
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
      const list = await load();
      const fresh = list.find((u) => u.id === view.user.id);
      if (fresh) setView({ mode: "edit", user: fresh });
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(user: User) {
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !user.enabled }),
      });
      const list = await load();
      if (view.mode === "edit" && view.user.id === user.id) {
        const fresh = list.find((u) => u.id === user.id);
        if (fresh) setView({ mode: "edit", user: fresh });
      }
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function deleteUser(user: User) {
    if (!window.confirm(`确认删除 API 用户「${user.name}」？此操作不可恢复。`)) {
      return;
    }
    setBusy(true);
    clearFlash();
    try {
      await api(`/admin/api/users/${user.id}`, { method: "DELETE" });
      setMsg("用户已删除");
      await load();
      setView({ mode: "list" });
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
      const data = await api<{ token: string }>(`/admin/api/users/${id}/token`, {
        method: "POST",
      });
      setToken(data.token);
      setMsg("Token 已重新生成（请立即复制）");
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
      密码 ≥8 位，须含大小写字母、数字与特殊字符。Web 登录功能预留，稍后上线普通用户登录页。
    </p>
  );

  if (view.mode === "create") {
    return (
      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>添加用户</h2>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={backToList}
            >
              返回
            </button>
          </div>
          <form className="stack form-narrow" onSubmit={(e) => void createUser(e)}>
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
                placeholder="留空 = 115 默认「云下载」"
              />
            </label>
            <label>
              别名（可选）
              <input
                value={pathAlias}
                onChange={(e) => setPathAlias(e.target.value)}
                placeholder="提交页下拉显示名，如「电影库」"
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
            <label>
              初始密码{webLogin ? "（必填）" : "（可选）"}
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required={webLogin}
                minLength={webLogin || password ? 8 : undefined}
              />
            </label>
            <label>
              确认密码
              <input
                type="password"
                autoComplete="new-password"
                value={password2}
                onChange={(e) => setPassword2(e.target.value)}
                required={webLogin || Boolean(password)}
                minLength={webLogin || password ? 8 : undefined}
              />
            </label>
            {passwordHints}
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
    return (
      <div className="stack">
        <section className="panel">
          <div className="panel-head">
            <h2>编辑用户</h2>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={backToList}
            >
              返回
            </button>
          </div>
          <form className="stack form-narrow" onSubmit={(e) => void saveEdit(e)}>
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
                placeholder="留空 = 115 默认「云下载」"
              />
            </label>
            <label>
              别名（可选）
              <input
                value={pathAlias}
                onChange={(e) => setPathAlias(e.target.value)}
                placeholder="提交页下拉显示名"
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
            <p className="muted">
              状态：{u.enabled ? "启用" : "停用"}
              {u.has_password ? " · 已设密码" : " · 未设密码"}
            </p>
            <div className="row">
              <button type="submit" disabled={busy}>
                保存
              </button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => void toggleEnabled(u)}
              >
                {u.enabled ? "停用" : "启用"}
              </button>
            </div>
          </form>

          <h3 className="section-subhead">API Token</h3>
          <div className="stack form-narrow">
            <div className="token-box">
              <code>{token || (busy ? "加载中…" : "—")}</code>
            </div>
            <div className="row">
              <button
                type="button"
                className="secondary"
                disabled={busy || !token}
                onClick={() => void copyToken(token)}
              >
                复制
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void generateToken(u.id)}
              >
                生成
              </button>
            </div>
          </div>

          <h3 className="section-subhead">重置密码</h3>
          <form
            className="stack form-narrow"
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
            <button type="submit" disabled={busy}>
              重置密码
            </button>
          </form>
        </section>
        {msg ? <div className="msg ok">{msg}</div> : null}
        {error ? <div className="msg error">{error}</div> : null}
      </div>
    );
  }

  return (
    <div className="stack">
      <section className="panel">
        <div className="panel-head">
          <h2>用户列表</h2>
          <button
            type="button"
            className="icon-btn"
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
          <p className="muted">暂无用户，点击右上角 + 添加</p>
        ) : (
          <ul className="user-list">
            {users.map((u) => (
              <li key={u.id} className="user-list-row">
                <div className="user-list-main">
                  <div className="user-list-name">{u.name}</div>
                  <div
                    className={
                      u.enabled ? "user-list-status ok" : "user-list-status off"
                    }
                  >
                    {u.enabled ? "启用" : "停用"}
                    {u.web_login_enabled ? " · Web" : ""}
                  </div>
                </div>
                <div className="user-list-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void toggleEnabled(u)}
                  >
                    {u.enabled ? "停用" : "启用"}
                  </button>
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => void openEdit(u)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="danger"
                    disabled={busy}
                    onClick={() => void deleteUser(u)}
                  >
                    删除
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
