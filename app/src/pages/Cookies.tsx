import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  api,
  cookieNavFromError,
  errMsg,
  type CookieNavStatus,
} from "../api";

type QrToken = {
  uid: string;
  time: number;
  sign: string;
  appType: string;
  qrcodeUrl: string;
};

type Props = {
  onValidityChange?: (status: CookieNavStatus) => void;
};

export default function CookiesPage({ onValidityChange }: Props) {
  const [text, setText] = useState("");
  const [quickText, setQuickText] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<QrToken | null>(null);
  const [qrStatus, setQrStatus] = useState("");
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const data = await api<{ configured: boolean; text: string }>(
          "/admin/api/cookies"
        );
        setText(data.text || "");
      } catch {
        // leave empty
      }
    })();
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  async function saveCookies(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/cookies", {
        method: "PUT",
        body: JSON.stringify({ text }),
      });
      setMsg("Cookie 已保存");
      try {
        await api("/admin/api/cookies/verify", { method: "POST" });
        onValidityChange?.("ok");
      } catch (verr) {
        onValidityChange?.(cookieNavFromError(verr));
      }
    } catch (err) {
      setError(errMsg(err));
      onValidityChange?.("bad");
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/cookies/verify", { method: "POST" });
      setMsg("Cookie 校验通过");
      onValidityChange?.("ok");
    } catch (err) {
      setError(errMsg(err));
      onValidityChange?.(cookieNavFromError(err));
    } finally {
      setBusy(false);
    }
  }

  async function clearCookies() {
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/cookies", { method: "DELETE" });
      setMsg("Cookie 已清除");
      setText("");
      onValidityChange?.("bad");
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  function applyQuickUpdate() {
    const raw = quickText.trim();
    if (!raw) {
      setError("请先粘贴 Cookie 字符串");
      return;
    }
    const cleaned = raw.replace(/^Cookie:\s*/i, "").trim();
    setText(cleaned);
    setQuickText("");
    setError("");
    setMsg("已更新到左侧配置，请点击「保存」写入系统");
  }

  function stopQrPoll() {
    if (pollRef.current) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }

  async function startQr() {
    setBusy(true);
    setError("");
    setMsg("");
    setQrStatus("");
    try {
      const data = await api<QrToken & { ok: boolean }>(
        "/admin/api/cookies/qr/start",
        { method: "POST", body: "{}" }
      );
      setQr(data);
      stopQrPoll();
      pollRef.current = window.setInterval(() => {
        void pollQr(data);
      }, 2000);
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
  }

  async function pollQr(token: QrToken) {
    try {
      const data = await api<{
        status: number;
        done: boolean;
        message?: string;
      }>("/admin/api/cookies/qr/poll", {
        method: "POST",
        body: JSON.stringify({
          uid: token.uid,
          time: token.time,
          sign: token.sign,
          appType: token.appType,
        }),
      });
      const label = data.message || String(data.status);
      setQrStatus(label);
      if (data.done) {
        stopQrPoll();
        setMsg("扫码登录成功，Cookie 已保存");
        setQr(null);
        onValidityChange?.("ok");
        try {
          const stored = await api<{ text: string }>("/admin/api/cookies");
          setText(stored.text || "");
        } catch {
          // ignore reload failure
        }
        return;
      }
      const failed =
        data.status < 0 ||
        data.message === "qr_expired" ||
        data.message === "qr_canceled";
      if (failed) {
        stopQrPoll();
        setError(label);
        setQr(null);
      }
    } catch (err) {
      stopQrPoll();
      setQrStatus(errMsg(err));
      setError(errMsg(err));
      setQr(null);
    }
  }

  return (
    <div className="stack">
      <div className="cookie-grid">
        <section className="panel">
          <h2>凭证配置</h2>
          <p className="muted">
            管理员会话下显示已保存的完整 Cookie。修改后点击保存。至少需包含 UID /
            CID / SEID。
          </p>
          <form className="stack" onSubmit={(e) => void saveCookies(e)}>
            <label>
              Cookie 文本
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="UID=...; CID=...; SEID=..."
                required
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="secondary btn-compact"
                disabled={busy}
                onClick={() => void verify()}
              >
                验证
              </button>
              <button type="submit" className="btn-compact" disabled={busy}>
                保存
              </button>
              <button
                type="button"
                className="danger btn-compact"
                disabled={busy}
                onClick={() => void clearCookies()}
              >
                清除
              </button>
            </div>
          </form>
        </section>

        <section className="panel">
          <h2>快速更新凭证</h2>
          <p className="muted">
            粘贴浏览器开发者工具中的 Cookie 字符串，支持{" "}
            <code>name=value; …</code> 或 <code>Cookie: …</code>。
          </p>
          <label>
            粘贴区
            <textarea
              value={quickText}
              onChange={(e) => setQuickText(e.target.value)}
              placeholder={"格式1: UID=...; CID=...; SEID=...\n格式2: Cookie: UID=...; CID=..."}
            />
          </label>
          <div className="row">
            <button
              type="button"
              className="btn-compact"
              disabled={busy}
              onClick={() => applyQuickUpdate()}
            >
              更新
            </button>
            <button
              type="button"
              className="secondary btn-compact"
              disabled={busy}
              onClick={() => void startQr()}
            >
              扫码
            </button>
          </div>
          {qr ? (
            <div className="stack" style={{ marginTop: "0.75rem" }}>
              <p className="muted">用 115 App 扫描下方二维码（或打开链接）：</p>
              <p>
                <a href={qr.qrcodeUrl} target="_blank" rel="noreferrer">
                  {qr.qrcodeUrl}
                </a>
              </p>
              {qr.qrcodeUrl ? (
                <img
                  src={qr.qrcodeUrl}
                  alt="115 登录二维码"
                  style={{ maxWidth: 220, background: "#fff", padding: 8 }}
                />
              ) : null}
              {qrStatus ? <div className="msg">{qrStatus}</div> : null}
            </div>
          ) : null}
        </section>
      </div>

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
