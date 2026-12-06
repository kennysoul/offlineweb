import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";

type Props = {
  state: SystemState;
  onStateChange: () => void;
};

type OidcAdmin = {
  configured: boolean;
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  hasClientSecret: boolean;
};

function EyeIcon({ crossed }: { crossed: boolean }) {
  if (crossed) {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          d="M3 3l18 18M10.6 10.6a2 2 0 002.8 2.8M9.9 5.1A9.8 9.8 0 0112 5c5 0 9.3 3.1 11 7-.5 1.2-1.3 2.4-2.3 3.4M6.1 6.1C4.2 7.4 2.8 9.1 2 12c1.7 3.9 6 7 11 7 1.4 0 2.7-.3 3.9-.8"
        />
      </svg>
    );
  }
  return (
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
  );
}

export default function Security({ state, onStateChange }: Props) {
  const [issuer, setIssuer] = useState("");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [redirectUri, setRedirectUri] = useState(
    `${window.location.origin}/auth/callback`
  );
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function applyConfig(data: OidcAdmin) {
    setIssuer(data.issuer || "");
    setClientId(data.clientId || "");
    setClientSecret(data.clientSecret || "");
    setRedirectUri(
      data.redirectUri || `${window.location.origin}/auth/callback`
    );
    setShowSecret(false);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await api<OidcAdmin>("/admin/api/security/oidc");
        if (cancelled) return;
        applyConfig(data);
      } catch {
        // Keep local defaults if load fails.
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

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
        "OIDC 全局客户端已保存。管理员/用户请到各自账号设置里绑定 IdP 身份。"
      );
      onStateChange();
      const data = await api<OidcAdmin>("/admin/api/security/oidc");
      applyConfig(data);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function resetOidc() {
    if (!window.confirm("确认重置全局 OIDC 客户端配置？已绑定身份也会失效。")) {
      return;
    }
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/security/oidc", { method: "DELETE" });
      setMsg("OIDC 全局配置已重置");
      setIssuer("");
      setClientId("");
      setClientSecret("");
      setShowSecret(false);
      setRedirectUri(`${window.location.origin}/auth/callback`);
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
          全局服务配置
          {state.oidcClientConfigured ? "（客户端已保存" : "（未配置"}
          {state.oidcConfigured ? " · 已有账号绑定" : ""}
          ）。填写标准 OIDC Issuer（本站会拉取{" "}
          <code>/.well-known/openid-configuration</code>
          ）。身份绑定请在「用户」里处理对应账号，不会自动把任意 IdP 用户映射为管理员。
        </p>
        <form
          className="stack"
          onSubmit={(e) => void saveOidc(e)}
          autoComplete="off"
        >
          <label>
            Issuer
            <input
              name="oidc_issuer"
              value={issuer}
              onChange={(e) => setIssuer(e.target.value)}
              placeholder="https://auth.example.com"
              required
              disabled={!loaded || busy}
              autoComplete="off"
            />
          </label>
          <label>
            Client ID
            <input
              name="oidc_client_id"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              required
              disabled={!loaded || busy}
              autoComplete="off"
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
            />
          </label>
          <label>
            Client Secret
            <div className="secret-input-wrap">
              <input
                name="oidc_client_secret"
                type={showSecret ? "text" : "password"}
                value={clientSecret}
                onChange={(e) => setClientSecret(e.target.value)}
                placeholder="Client Secret"
                required
                disabled={!loaded || busy}
                autoComplete="off"
                data-1p-ignore
                data-lpignore="true"
                data-bwignore
                spellCheck={false}
              />
              <button
                type="button"
                className="secret-toggle"
                aria-label={showSecret ? "隐藏 Client Secret" : "显示 Client Secret"}
                title={showSecret ? "隐藏" : "显示"}
                disabled={!loaded || busy}
                onClick={() => setShowSecret((v) => !v)}
              >
                <EyeIcon crossed={!showSecret} />
              </button>
            </div>
          </label>
          <label>
            Redirect URI
            <input
              name="oidc_redirect_uri"
              value={redirectUri}
              onChange={(e) => setRedirectUri(e.target.value)}
              required
              disabled={!loaded || busy}
              autoComplete="off"
            />
          </label>
          <div className="row">
            <button
              type="submit"
              className="btn-compact"
              disabled={!loaded || busy}
            >
              保存
            </button>
            <button
              type="button"
              className="secondary btn-compact"
              disabled={
                busy || (!state.oidcConfigured && !state.oidcClientConfigured)
              }
              onClick={() => void resetOidc()}
            >
              重置
            </button>
          </div>
        </form>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
