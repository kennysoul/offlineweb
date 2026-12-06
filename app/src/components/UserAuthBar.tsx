import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, errMsg, type SystemState } from "../api";
import {
  createPasskey,
  type PublicKeyCredentialCreationOptionsJSON,
} from "../webauthn";
import { GlobeIcon, OidcIcon, PasskeyIcon } from "./AuthIcons";
import Modal from "./Modal";

export type AuthUser = {
  id: string;
  name: string;
  role: "admin" | "user";
  web_login_enabled: boolean;
  password_login_enabled: boolean;
  has_password: boolean;
  passkey_count: number;
  oidc_bound: boolean;
  enabled: boolean;
};

type ModalKind = "passkey" | "oidc" | null;

type PasskeyRow = { id: string; name: string; created_at: number };

type Props = {
  user: AuthUser;
  state: SystemState;
  busy?: boolean;
  /** list = icon chips; manage = text toggles/buttons for edit page */
  variant?: "chips" | "manage";
  /** Extra buttons after Web (e.g. 停用/删除), manage variant only */
  accountActions?: ReactNode;
  onChanged: () => void | Promise<void>;
  onMessage?: (msg: string) => void;
  onError?: (msg: string) => void;
};

export default function UserAuthBar({
  user,
  state,
  busy: parentBusy,
  variant = "chips",
  accountActions,
  onChanged,
  onMessage,
  onError,
}: Props) {
  const [modal, setModal] = useState<ModalKind>(null);
  const [busy, setBusy] = useState(false);
  const [passkeys, setPasskeys] = useState<PasskeyRow[]>([]);
  const [pkName, setPkName] = useState("");

  const locked = Boolean(parentBusy || busy);
  const isAdmin = user.role === "admin";
  const webOn = isAdmin ? true : user.web_login_enabled;
  const passwordOn = isAdmin
    ? state.passwordLoginEnabled
    : user.password_login_enabled;
  const pkOn = user.passkey_count > 0;
  const oidcOn = user.oidc_bound;

  useEffect(() => {
    if (modal !== "passkey") return;
    let cancelled = false;
    void (async () => {
      try {
        if (isAdmin) {
          const data = await api<{ passkeys: PasskeyRow[] }>(
            "/admin/api/passkeys"
          );
          if (!cancelled) setPasskeys(data.passkeys ?? []);
        } else {
          const data = await api<{ passkeys: PasskeyRow[] }>(
            `/admin/api/users/${user.id}/passkeys`
          );
          if (!cancelled) setPasskeys(data.passkeys ?? []);
        }
      } catch (e) {
        onError?.(errMsg(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [modal, isAdmin, user.id, onError]);

  function closeModal() {
    setModal(null);
    setPkName("");
  }

  async function run(action: () => Promise<void>, okMsg: string) {
    setBusy(true);
    try {
      await action();
      onMessage?.(okMsg);
      await onChanged();
      closeModal();
    } catch (e) {
      onError?.(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function setWebLogin(enabled: boolean) {
    if (isAdmin) return;
    await run(async () => {
      await api(`/admin/api/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ web_login_enabled: enabled }),
      });
    }, enabled ? "已启用 Web 登录" : "已停用 Web 登录（密码保留）");
  }

  async function setPasswordLogin(enabled: boolean) {
    if (isAdmin) {
      await run(async () => {
        await api("/admin/api/security/password-login", {
          method: "POST",
          body: JSON.stringify({ enabled }),
        });
      }, enabled ? "已启用密码登录" : "已停用密码登录");
      return;
    }
    await run(async () => {
      await api(`/admin/api/users/${user.id}/password-login`, {
        method: "POST",
        body: JSON.stringify({ enabled }),
      });
    }, enabled ? "已启用密码登录" : "已停用密码登录");
  }

  async function registerAdminPasskey(e: FormEvent) {
    e.preventDefault();
    if (!isAdmin) return;
    setBusy(true);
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
      onMessage?.("Passkey 已注册");
      setPkName("");
      const data = await api<{ passkeys: PasskeyRow[] }>("/admin/api/passkeys");
      setPasskeys(data.passkeys ?? []);
      await onChanged();
    } catch (err) {
      onError?.(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function deletePasskey(pkId: string) {
    setBusy(true);
    try {
      if (isAdmin) {
        await api(`/admin/api/passkey/${pkId}`, { method: "DELETE" });
      } else {
        await api(`/admin/api/users/${user.id}/passkeys/${pkId}`, {
          method: "DELETE",
        });
      }
      onMessage?.("Passkey 已删除");
      setPasskeys((prev) => prev.filter((p) => p.id !== pkId));
      await onChanged();
    } catch (e) {
      onError?.(errMsg(e));
    } finally {
      setBusy(false);
    }
  }

  async function unbindOidc() {
    await run(async () => {
      if (isAdmin) {
        await api("/admin/api/security/oidc/bind", { method: "DELETE" });
      } else {
        await api(`/admin/api/users/${user.id}/oidc`, { method: "DELETE" });
      }
    }, "已解绑 OIDC");
  }

  const passwordDisabled =
    locked || (!isAdmin && !user.web_login_enabled);
  const passkeyDisabled =
    locked || (!isAdmin && !user.web_login_enabled);
  const oidcDisabled =
    locked ||
    (!isAdmin && !user.web_login_enabled) ||
    (!isAdmin && !state.oidcConfigured && !state.oidcClientConfigured);

  const manageBar = (
    <div className="auth-bar auth-bar-manage" role="group" aria-label="登录方式">
      {!isAdmin ? (
        <button
          type="button"
          className={`btn-compact${webOn ? "" : " secondary"}`}
          disabled={locked}
          onClick={() => void setWebLogin(!webOn)}
        >
          {webOn ? "停用 Web" : "启用 Web"}
        </button>
      ) : null}
      {accountActions}
      <button
        type="button"
        className={`btn-compact${passwordOn ? "" : " secondary"}`}
        disabled={passwordDisabled}
        onClick={() => void setPasswordLogin(!passwordOn)}
      >
        {passwordOn ? "停用密码" : "启用密码"}
      </button>
      <button
        type="button"
        className={`btn-compact secondary${pkOn ? " auth-text-on" : ""}`}
        disabled={passkeyDisabled}
        onClick={() => setModal("passkey")}
      >
        Passkey{pkOn ? ` · ${user.passkey_count}` : ""}
      </button>
      <button
        type="button"
        className={`btn-compact secondary${oidcOn ? " auth-text-on" : ""}`}
        disabled={oidcDisabled}
        onClick={() => setModal("oidc")}
      >
        OIDC{oidcOn ? " · 已绑" : ""}
      </button>
    </div>
  );

  const chipsBar = (
    <div className="auth-bar" role="group" aria-label="登录方式">
      {!isAdmin ? (
        <button
          type="button"
          className={`auth-chip icon-only${webOn ? " on" : " off"}`}
          title={webOn ? "Web / 密码登录：开" : "Web 登录：关"}
          disabled={locked}
          onClick={() => void setWebLogin(!webOn)}
        >
          <GlobeIcon />
        </button>
      ) : null}
      <button
        type="button"
        className={`auth-chip icon-only${pkOn ? " on" : " off"}`}
        title={pkOn ? `Passkey：${user.passkey_count}` : "Passkey：未设置"}
        disabled={passkeyDisabled}
        onClick={() => setModal("passkey")}
      >
        <PasskeyIcon />
      </button>
      <button
        type="button"
        className={`auth-chip icon-only${oidcOn ? " on" : " off"}`}
        title={oidcOn ? "OIDC：已绑定" : "OIDC：未绑定"}
        disabled={oidcDisabled}
        onClick={() => setModal("oidc")}
      >
        <OidcIcon />
      </button>
    </div>
  );

  return (
    <>
      {variant === "manage" ? manageBar : chipsBar}

      {modal === "passkey" ? (
        <Modal title={`Passkey · ${user.name}`} onClose={closeModal}>
          {isAdmin ? (
            <form
              className="user-edit-inline"
              onSubmit={(e) => void registerAdminPasskey(e)}
            >
              <input
                value={pkName}
                onChange={(e) => setPkName(e.target.value)}
                placeholder="名称（可选）"
              />
              <button type="submit" className="btn-compact" disabled={locked}>
                注册
              </button>
            </form>
          ) : (
            <p className="muted hint-tight">
              普通用户须自行在「设置」注册 Passkey；此处可查看/删除。
            </p>
          )}
          {passkeys.length === 0 ? (
            <p className="muted hint-tight">尚未注册 Passkey</p>
          ) : (
            <ul className="passkey-list">
              {passkeys.map((pk) => (
                <li key={pk.id} className="passkey-list-row">
                  <span>{pk.name || "（未命名）"}</span>
                  <code>{pk.id.slice(0, 8)}…</code>
                  <button
                    type="button"
                    className="danger btn-compact"
                    disabled={locked}
                    onClick={() => void deletePasskey(pk.id)}
                  >
                    删除
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Modal>
      ) : null}

      {modal === "oidc" ? (
        <Modal title={`OIDC · ${user.name}`} onClose={closeModal}>
          <p className="muted hint-tight">
            当前：{oidcOn ? "已绑定" : "未绑定"}
            {!isAdmin
              ? "。绑定须用户自行完成；管理员可在此解绑。"
              : state.oidcClientConfigured
                ? "。可绑定/解绑管理员身份。"
                : "。请先在全局 OIDC 设置保存客户端。"}
          </p>
          <div className="row">
            {isAdmin ? (
              <button
                type="button"
                className="btn-compact"
                disabled={locked || !state.oidcClientConfigured}
                onClick={() => {
                  window.location.href = "/admin/api/security/oidc/bind";
                }}
              >
                {oidcOn ? "重新绑定" : "绑定"}
              </button>
            ) : null}
            <button
              type="button"
              className="secondary btn-compact"
              disabled={locked || !oidcOn}
              onClick={() => void unbindOidc()}
            >
              解绑
            </button>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
