import { useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";

type Props = {
  state: SystemState;
  onStateChange: () => void;
};

export default function Security({ state, onStateChange }: Props) {
  const [issuer, setIssuer] = useState("https://auth.example.com");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [redirectUri, setRedirectUri] = useState(
    `${window.location.origin}/auth/callback`
  );
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function saveOidc(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/security/oidc", {
        method: "PUT",
        body: JSON.stringify({ issuer, clientId, clientSecret, redirectUri }),
      });
      setMsg(
        "OIDC 客户端配置已保存；请点击「绑定身份」完成管理员绑定后才会启用登录。"
      );
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function bindOidc() {
    window.location.href = "/admin/api/security/oidc/bind";
  }

  async function clearOidc() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/security/oidc", { method: "DELETE" });
      setMsg("OIDC 已断开");
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>OIDC 设置</h2>
        <p className="muted">
          状态：
          {state.oidcConfigured
            ? "已绑定（可用于登录）"
            : state.oidcClientConfigured
              ? "客户端已保存，尚未绑定身份"
              : "未配置"}
          。填写标准 OIDC Issuer（本站会拉取{" "}
          <code>/.well-known/openid-configuration</code>
          ）。须在本站完成身份绑定，不会自动映射任意 IdP 用户为管理员。
        </p>
        <form className="stack" onSubmit={saveOidc}>
          <label>
            Issuer
            <input value={issuer} onChange={(e) => setIssuer(e.target.value)} required />
          </label>
          <label>
            Client ID
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} required />
          </label>
          <label>
            Client Secret
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              required
            />
          </label>
          <label>
            Redirect URI
            <input
              value={redirectUri}
              onChange={(e) => setRedirectUri(e.target.value)}
              required
            />
          </label>
          <div className="row">
            <button type="submit" disabled={busy}>
              保存 OIDC
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || !state.oidcClientConfigured}
              onClick={bindOidc}
            >
              绑定身份
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy || (!state.oidcConfigured && !state.oidcClientConfigured)}
              onClick={() => void clearOidc()}
            >
              断开 OIDC
            </button>
          </div>
        </form>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
