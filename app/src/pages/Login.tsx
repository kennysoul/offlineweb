import { useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";
import { getPasskey, type PublicKeyCredentialRequestOptionsJSON } from "../webauthn";

type Props = {
  state: SystemState;
  onDone: () => void;
};

export default function Login({ state, onDone }: Props) {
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
      <p className="muted">offlineweb 管理端</p>
      <div className="stack">
        {state.passwordLoginEnabled ? (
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
            <button type="submit" disabled={busy}>
              密码登录
            </button>
          </form>
        ) : (
          <p className="muted">密码登录已关闭</p>
        )}

        {state.passkeyConfigured ? (
          <button type="button" className="secondary" disabled={busy} onClick={loginPasskey}>
            使用 Passkey 登录
          </button>
        ) : null}

        {state.pauthConfigured ? (
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => {
              window.location.href = "/admin/api/login/pauth/start";
            }}
          >
            使用 pauth 登录
          </button>
        ) : null}

        {!state.passwordLoginEnabled &&
        !state.passkeyConfigured &&
        !state.pauthConfigured ? (
          <div className="msg error">没有可用的登录方式</div>
        ) : null}

        {error ? <div className="msg error">{error}</div> : null}
      </div>
    </div>
  );
}
