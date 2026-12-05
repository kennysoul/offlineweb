import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

type User = {
  id: string;
  name: string;
  path_id: string;
  path_alias: string;
  enabled: boolean;
  created_at: number;
  updated_at: number;
};

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([]);
  const [name, setName] = useState("");
  const [pathId, setPathId] = useState("");
  const [pathAlias, setPathAlias] = useState("");
  const [revealed, setRevealed] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const data = await api<{ users: User[] }>("/admin/api/users");
    setUsers(data.users ?? []);
  }

  useEffect(() => {
    void load().catch((e) => setError(errMsg(e)));
  }, []);

  async function createUser(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const created = await api<{ id: string; token: string }>("/admin/api/users", {
        method: "POST",
        body: JSON.stringify({
          name,
          path_id: pathId,
          path_alias: pathAlias,
        }),
      });
      setName("");
      setPathId("");
      setPathAlias("");
      setRevealed((prev) => ({ ...prev, [created.id]: created.token }));
      setMsg("用户已创建，Token 已生成（请立即复制）");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function toggleEnabled(user: User) {
    setBusy(true);
    setError("");
    try {
      await api(`/admin/api/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ enabled: !user.enabled }),
      });
      await load();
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
    setError("");
    setMsg("");
    try {
      await api(`/admin/api/users/${user.id}`, { method: "DELETE" });
      setRevealed((prev) => {
        const next = { ...prev };
        delete next[user.id];
        return next;
      });
      setMsg("用户已删除");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function rotateToken(id: string) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const data = await api<{ token: string }>(`/admin/api/users/${id}/token`, {
        method: "POST",
      });
      setRevealed((prev) => ({ ...prev, [id]: data.token }));
      setMsg("Token 已生成/轮换（请立即复制）");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function revealToken(id: string) {
    setBusy(true);
    setError("");
    try {
      const data = await api<{ token: string }>(`/admin/api/users/${id}/token`);
      setRevealed((prev) => ({ ...prev, [id]: data.token }));
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyToken(token: string) {
    try {
      await navigator.clipboard.writeText(token);
      setMsg("Token 已复制");
    } catch {
      setError("复制失败，请手动选中复制");
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>创建 API 用户</h2>
        <form className="stack form-narrow" onSubmit={createUser}>
          <label>
            名称
            <input value={name} onChange={(e) => setName(e.target.value)} required />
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
          <p className="muted">
            留空 path_id 时不强制目录，115 会落到官方默认「云下载」。别名供提交页
            path 下拉使用；未填别名则显示用户名称。
          </p>
          <button type="submit" disabled={busy}>
            创建
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>用户列表</h2>
        {users.length === 0 ? (
          <p className="muted">暂无用户</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>别名</th>
                  <th>path_id</th>
                  <th>状态</th>
                  <th>Token</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.id}>
                    <td>{u.name}</td>
                    <td>{u.path_alias || "—"}</td>
                    <td>
                      <code>{u.path_id || "（云下载）"}</code>
                    </td>
                    <td>{u.enabled ? "启用" : "停用"}</td>
                    <td>
                      {revealed[u.id] ? (
                        <div className="stack">
                          <div className="token-box">
                            <code>{revealed[u.id]}</code>
                          </div>
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => void copyToken(revealed[u.id]!)}
                          >
                            复制
                          </button>
                        </div>
                      ) : (
                        <span className="muted">未展示</span>
                      )}
                    </td>
                    <td>
                      <div className="row">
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
                          disabled={busy}
                          onClick={() => void rotateToken(u.id)}
                        >
                          生成/轮换
                        </button>
                        <button
                          type="button"
                          className="secondary"
                          disabled={busy}
                          onClick={() => void revealToken(u.id)}
                        >
                          回显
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
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
