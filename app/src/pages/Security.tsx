import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg, type SystemState } from "../api";
import {
  createPasskey,
  type PublicKeyCredentialCreationOptionsJSON,
} from "../webauthn";

type PasskeyRow = { id: string; name: string; created_at: number };

type Props = {
  state: SystemState;
  onStateChange: () => void;
};

export default function Security({ state, onStateChange }: Props) {
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [pkName, setPkName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [issuer, setIssuer] = useState("https://auth.example.com");
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const [redirectUri, setRedirectUri] = useState(
    `${window.location.origin}/auth/callback`
  );
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadPasskeys() {
    try {
      const data = await api<{ passkeys: PasskeyRow[] }>("/admin/api/passkeys");
      setPasskeys(data.passkeys ?? []);
    } catch {
      setPasskeys([]);
    }
  }

  useEffect(() => {
    void loadPasskeys();
  }, []);

  async function togglePassword(enabled: boolean) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/security/password-login", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      setMsg(enabled ? "已启用密码登录" : "已关闭密码登录");
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError("两次输入的新密码不一致");
      return;
    }
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/security/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMsg("密码已更新");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function registerPasskey(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const options = await api<PublicKeyCredentialCreationOptionsJSON>(
        "/admin/api/passkey/register/options",
        { method: "POST" }
      );
      const attestation = await createPasskey(options);
      await api("/admin/api/passkey/register/verify", {
        method: "POST",
        body: JSON.stringify({ ...attestation, name: pkName }),
      });
      setPkName("");
      setMsg("Passkey 已注册");
      await loadPasskeys();
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function deletePasskey(id: string) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api(`/admin/api/passkey/${id}`, { method: "DELETE" });
      setMsg("Passkey 已删除");
      await loadPasskeys();
      onStateChange();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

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
        <h2>密码登录</h2>
        <p className="muted">
          当前：{state.passwordLoginEnabled ? "已启用" : "已关闭"}。关闭前须已绑定
          Passkey 或 OIDC。
        </p>
        <div className="row">
          <button
            type="button"
            disabled={busy || state.passwordLoginEnabled}
            onClick={() => void togglePassword(true)}
          >
            启用
          </button>
          <button
            type="button"
            className="secondary"
            disabled={busy || !state.passwordLoginEnabled}
            onClick={() => void togglePassword(false)}
          >
            关闭
          </button>
        </div>

        <h3 className="section-subhead">修改密码</h3>
        <form className="stack form-narrow" onSubmit={(e) => void changePassword(e)}>
          <label>
            当前密码
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              required
            />
          </label>
          <label>
            新密码（≥8 位，须含大小写、数字、特殊字符）
            <input
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              minLength={8}
              required
            />
          </label>
          <label>
            确认新密码
            <input
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              minLength={8}
              required
            />
          </label>
          <button type="submit" disabled={busy}>
            更新密码
          </button>
        </form>
      </section>

      <section className="panel">
        <h2>Passkey</h2>
        <form className="stack" onSubmit={registerPasskey}>
          <label>
            名称（可选）
            <input value={pkName} onChange={(e) => setPkName(e.target.value)} />
          </label>
          <button type="submit" disabled={busy}>
            注册 Passkey
          </button>
        </form>
        {passkeys.length === 0 ? (
          <p className="muted">尚未注册 Passkey</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>名称</th>
                  <th>ID</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {passkeys.map((pk) => (
                  <tr key={pk.id}>
                    <td>{pk.name || "（未命名）"}</td>
                    <td>
                      <code>{pk.id.slice(0, 8)}…</code>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="danger"
                        disabled={busy}
                        onClick={() => void deletePasskey(pk.id)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>OIDC</h2>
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
