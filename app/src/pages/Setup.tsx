import { useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

type Props = { onDone: () => void };

export default function Setup({ onDone }: Props) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/api/setup", {
        method: "POST",
        body: JSON.stringify({ username, password }),
      });
      onDone();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-card panel">
      <h1>初始化</h1>
      <p className="muted">创建首次部署：创建管理员用户名与密码。完成后可用密码登录。</p>
      <form className="stack" onSubmit={onSubmit}>
        <label>
          用户名
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            required
          />
        </label>
        <label>
          密码（≥8 位，须含大小写、数字、特殊字符）
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
            minLength={8}
            required
          />
        </label>
        {error ? <div className="msg error">{error}</div> : null}
        <button type="submit" className="btn-compact" disabled={busy}>
          {busy ? "提交中…" : "完成 Setup"}
        </button>
      </form>
    </div>
  );
}
