import { useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";
import { getPasskey, type PublicKeyCredentialRequestOptionsJSON } from "../webauthn";

type Props = {
  state: SystemState;
  onDone: () => void;
};

export default function Login({ state, onDone }: Props) {
  const hasPasskey = state.passkeyConfigured;
  const hasOidc = state.oidcConfigured;
  // If neither Passkey nor OIDC is available, open password form by default.
  const [showPassword, setShowPassword] = useState(!hasPasskey && !hasOidc);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function loginPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/admin/api/login/password", {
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

  async function loginPasskey() {
    setBusy(true);
    setError("");
    try {
      const options = await api<PublicKeyCredentialRequestOptionsJSON>(
        "/admin/api/login/passkey/options",
        { method: "POST" }
      );
      const assertion = await getPasskey(options);
      await api("/admin/api/login/passkey/verify", {
        method: "POST",
        body: JSON.stringify(assertion),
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
      <h1>登录</h1>
      <p className="muted">离线任务管理</p>
      <div className="stack">
        {hasPasskey ? (
          <button
            type="button"
            className="btn-compact"
            disabled={busy}
            onClick={() => void loginPasskey()}
          >
            使用 Passkey 登录
          </button>
        ) : null}

        {hasOidc ? (
          <button
            type="button"
            className="secondary btn-compact"
            disabled={busy}
            onClick={() => {
              window.location.href = "/admin/api/login/oidc/start";
            }}
          >
            使用 OIDC 登录
          </button>
        ) : null}

        <button
          type="button"
          className="login-toggle-password"
          aria-expanded={showPassword}
          aria-label={showPassword ? "隐藏密码登录" : "显示密码登录"}
          title={showPassword ? "隐藏密码登录" : "显示密码登录"}
          disabled={busy}
          onClick={() => setShowPassword((v) => !v)}
        >
          {showPassword ? "🔺" : "🔻"}
        </button>

        {showPassword ? (
          <form className="stack" onSubmit={loginPassword}>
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
              密码
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
            <button type="submit" className="btn-compact" disabled={busy}>
              密码登录
            </button>
          </form>
        ) : null}

        {error ? <div className="msg error">{error}</div> : null}
      </div>
    </div>
  );
}
