import { useEffect, useState, type FormEvent } from "react";
import { api, errMsg } from "../api";
import {
  buildFilledOfflineSkillMd,
  downloadTextFile,
  fetchUserApiToken,
} from "../lib/offline-skill";
import {
  createPasskey,
  type PublicKeyCredentialCreationOptionsJSON,
} from "../webauthn";

type Me = {
  id: string;
  name: string;
  password_login_enabled: boolean;
  has_password: boolean;
  oidc_bound: boolean;
  passkey_count: number;
};

type PasskeyRow = { id: string; name: string; created_at: number };

type Props = {
  onChanged?: () => void;
};

export default function UserSettings({ onChanged }: Props) {
  const [me, setMe] = useState<Me | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [token, setToken] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [pkName, setPkName] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function load() {
    const [meData, pkData, tokenData] = await Promise.all([
      api<Me>("/user/api/me"),
      api<{ passkeys: PasskeyRow[] }>("/user/api/passkeys"),
      api<{ token: string }>("/user/api/token").catch(() => ({ token: "" })),
    ]);
    setMe(meData);
    setPasskeys(pkData.passkeys ?? []);
    setToken(tokenData.token || "");
  }

  useEffect(() => {
    void load().catch((e) => setError(errMsg(e)));
  }, []);

  async function togglePasswordLogin(enabled: boolean) {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/user/api/password-login", {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
      setMsg(enabled ? "已启用密码登录" : "已关闭密码登录");
      await load();
      onChanged?.();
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
      await api("/user/api/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMsg("密码已更新");
      await load();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function generateToken() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const data = await api<{ token: string }>("/user/api/token", {
        method: "POST",
      });
      setToken(data.token);
      setMsg("Token 已生成");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyToken() {
    try {
      await navigator.clipboard.writeText(token);
      setMsg("Token 已复制");
    } catch {
      setError("复制失败，请手动选中复制");
    }
  }

  async function downloadFilledSkill() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      const t = token || (await fetchUserApiToken());
      const md = buildFilledOfflineSkillMd({
        origin: window.location.origin,
        token: t,
      });
      downloadTextFile("offline-task-SKILL.md", md);
      setMsg("已下载完整 Skill（含网址与 Token，请勿外传）");
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function unbindOidc() {
    if (!window.confirm("确认解绑 OIDC 身份？")) return;
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/user/api/oidc", { method: "DELETE" });
      setMsg("已解绑 OIDC");
      await load();
      onChanged?.();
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
        "/user/api/passkey/register/options",
        { method: "POST" }
      );
      const attestation = await createPasskey(options);
      await api("/user/api/passkey/register/verify", {
        method: "POST",
        body: JSON.stringify({ ...attestation, name: pkName }),
      });
      setPkName("");
      setMsg("Passkey 已注册");
      await load();
      onChanged?.();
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
      await api(`/user/api/passkey/${id}`, { method: "DELETE" });
      setMsg("Passkey 已删除");
      await load();
      onChanged?.();
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  if (!me) {
    return (
      <div className="stack">
        <p className="muted">加载中…</p>
        {error ? <div className="msg error">{error}</div> : null}
      </div>
    );
  }

  return (
    <div className="stack users-page">
      <section className="panel panel-compact">
        <div className="panel-head panel-head-tight">
          <h2>设置 · {me.name}</h2>
        </div>

        <h3 className="section-subhead">密码登录</h3>
        <p className="muted hint-tight">
          {me.password_login_enabled ? "已启用" : "已关闭"} · 关闭前须已绑定 Passkey
          或 OIDC
        </p>
        <div className="row">
          <button
            type="button"
            className="btn-compact"
            disabled={busy || me.password_login_enabled}
            onClick={() => void togglePasswordLogin(true)}
          >
            启用密码登录
          </button>
          <button
            type="button"
            className="secondary btn-compact"
            disabled={busy || !me.password_login_enabled}
            onClick={() => void togglePasswordLogin(false)}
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

        <h3 className="section-subhead">API Token</h3>
        <div className="stack stack-tight form-narrow">
          <div className="token-box token-box-compact">
            <code>{token || "尚未生成"}</code>
          </div>
          <div className="row">
            <button
              type="button"
              className="secondary btn-compact"
              disabled={busy || !token}
              onClick={() => void downloadFilledSkill()}
              title="下载已填入当前网址与 Token 的 AI Skill"
            >
              下载 Skill
            </button>
            <button
              type="button"
              className="secondary btn-compact"
              disabled={busy || !token}
              onClick={() => void copyToken()}
            >
              复制
            </button>
            <button
              type="button"
              className="btn-compact"
              disabled={busy}
              onClick={() => void generateToken()}
            >
              {token ? "重新生成" : "生成"}
            </button>
          </div>
          <p className="muted hint-tight">
            「下载 Skill」会生成含本站地址与你的 Token 的完整版，仅自己使用；帮助页提供的是脱敏模板。
          </p>
        </div>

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
                        className="danger btn-compact"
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

        <h3 className="section-subhead">OIDC</h3>
        <p className="muted hint-tight">
          {me.oidc_bound
            ? "已绑定 IdP，可用 OIDC 登录"
            : "未绑定 · 管理员配置 OIDC 后可在此绑定"}
        </p>
        <div className="row">
          <button
            type="button"
            className="btn-compact"
            disabled={busy}
            onClick={() => {
              window.location.href = "/user/api/oidc/bind";
            }}
          >
            {me.oidc_bound ? "重新绑定" : "绑定 OIDC"}
          </button>
          <button
            type="button"
            className="secondary btn-compact"
            disabled={busy || !me.oidc_bound}
            onClick={() => void unbindOidc()}
          >
            解绑
          </button>
        </div>
      </section>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
