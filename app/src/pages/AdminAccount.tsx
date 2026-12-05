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

/** Web-login security controls for the admin account (password + Passkey). */
export default function AdminAccount({ state, onStateChange }: Props) {
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [pkName, setPkName] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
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

  return (
    <div className="stack stack-tight">
      <h3 className="section-subhead">密码登录</h3>
      <p className="muted hint-tight">
        {state.passwordLoginEnabled ? "已启用" : "已关闭"}
        {state.passkeyConfigured ? " · Passkey" : " · 无 Passkey"}
        · 关闭前须已绑定 Passkey 或 OIDC
      </p>
      <div className="row">
        <button
          type="button"
          className="btn-compact"
          disabled={busy || state.passwordLoginEnabled}
          onClick={() => void togglePassword(true)}
        >
          启用密码登录
        </button>
        <button
          type="button"
          className="secondary btn-compact"
          disabled={busy || !state.passwordLoginEnabled}
          onClick={() => void togglePassword(false)}
        >
          关闭密码登录
        </button>
      </div>

      <h3 className="section-subhead">修改密码</h3>
      <form className="stack stack-tight form-narrow" onSubmit={(e) => void changePassword(e)}>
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
        <button type="submit" className="btn-compact" disabled={busy}>
          更新密码
        </button>
      </form>

      <h3 className="section-subhead">Passkey</h3>
      <form className="stack stack-tight form-narrow" onSubmit={registerPasskey}>
        <label>
          名称（可选）
          <input value={pkName} onChange={(e) => setPkName(e.target.value)} />
        </label>
        <button type="submit" className="btn-compact" disabled={busy}>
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

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
