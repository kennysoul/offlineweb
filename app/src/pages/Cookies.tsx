import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errMsg } from "../api";

type QrToken = {
  uid: string;
  time: number;
  sign: string;
  appType: string;
  qrcodeUrl: string;
};

export default function CookiesPage() {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [qr, setQr] = useState<QrToken | null>(null);
  const [qrStatus, setQrStatus] = useState("");
  const pollRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
  }, []);

  async function saveCookies(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMsg("");
    try {
      await api("/admin/api/cookies", {
        method: "PUT",
        body: JSON.stringify({ text }),
      });
      setMsg("Cookie 已保存");
      setText("");
    } catch (err) {
      setError(errMsg(err));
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
    } catch (err) {
      setError(errMsg(err));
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
    } catch (err) {
      setError(errMsg(err));
    } finally {
      setBusy(false);
    }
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
      <section className="panel">
        <h2>粘贴 115 Cookie</h2>
        <form className="stack" onSubmit={saveCookies}>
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
            <button type="submit" disabled={busy}>
              保存
            </button>
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void verify()}
            >
              校验
            </button>
            <button
              type="button"
              className="danger"
              disabled={busy}
              onClick={() => void clearCookies()}
            >
              清除
            </button>
          </div>
        </form>
      </section>

      <section className="panel">
        <h2>扫码登录</h2>
        <button type="button" disabled={busy} onClick={() => void startQr()}>
          开始扫码
        </button>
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

      {msg ? <div className="msg ok">{msg}</div> : null}
      {error ? <div className="msg error">{error}</div> : null}
    </div>
  );
}
