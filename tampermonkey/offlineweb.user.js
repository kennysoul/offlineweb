// ==UserScript==
// @name         ofd
// @namespace    https://github.com/example/offlineweb
// @version      1.1.2
// @description  自定义服务专用脚本
// @author       offlineweb
// @license      MIT
// @match        *://*/*
// @exclude      *://115.com/*
// @exclude      *://*.115.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      *
// @run-at       document-idle
// ==/UserScript==

/**
 * 链接识别 / 页内扫描逻辑参考 115 Plus evo（link-handler + detect-rules + site-scripts）。
 * 提交目标改为 Offlineweb：POST /api/v1/tasks 或 /api/v1/tasks/torrent。
 * 用户只需配置：服务 URL + API Token。
 * 默认劫持 magnet/ed2k 点击直接提交（可在设置关闭）。
 */
(function () {
  "use strict";

  // 防止油猴重复安装 / 重复注入各跑一遍 → 两个 ofd
  if (window.__OFFLINEWEB_OFD__) return;
  window.__OFFLINEWEB_OFD__ = true;

  const STORAGE_ORIGIN = "offlineweb_origin";
  const STORAGE_TOKEN = "offlineweb_token";
  /** 默认 true：点击 magnet/ed2k 直接提交离线 */
  const STORAGE_HIJACK = "offlineweb_hijack_magnet";
  const BTN_CLASS = "send-to-offlineweb-button";
  const BTN_KEY_ATTR = "data-ow-key";

  const MAGNET_REGEX =
    /magnet:\?xt=urn:btih:[a-zA-Z0-9]{32,40}(&[^=]+=[^&]*)*?/gi;
  const BTIH_REGEX = /urn:btih:([a-zA-Z0-9]{32,40})/i;
  const TORRENT_REGEX = /[\w\-.]+\.torrent($|\?|#)/i;
  const ED2K_REGEX = /ed2k:\/\/\|file\|.+?\|\d+?\|.+?\|/i;
  const ED2K_TEXT_REGEX =
    /ed2k:\/\/\|file\|[^|]+\|\d+\|[a-fA-F0-9]{32}\|(?:h=[a-fA-F0-9]{32}\|)?(?:\/)?/gi;

  /** 与 115 Plus evo DEFAULT_RULES 对齐（可后续菜单扩展，默认内置） */
  const DEFAULT_SIDHUB_SCRIPT = `match = function (url) {
  return typeof url === 'string' && url.includes('link_start/?seed_id=');
};

extract = function (html, url) {
  const m = String(html || '').match(/const\\s+data\\s*=\\s*"([A-Za-z0-9+/=]+)"/);
  if (!m) return null;
  try {
    return atob(m[1]);
  } catch (e) {
    return null;
  }
};
`;

  const DEFAULT_RULES = {
    whitelist: [
      "apple.com",
      "github.com",
      "google.com",
      "microsoft.com",
      "youtube.com",
    ],
    siteRules: {
      "*": ["mod=attachment&aid", "attach-download"],
    },
    siteScripts: {
      "sidhub.cc": DEFAULT_SIDHUB_SCRIPT,
    },
  };

  const config = {
    // 对齐 115 Plus link-handler 默认蓝，文案改为 ofd 以示区别
    buttonColor: "#0078d7",
    customRuleColor: "#FFA500",
    successColor: "#43a047",
    errorColor: "#e53935",
    uncertainColor: "#FFA500",
    disabledColor: "#999999",
    triggerDelay: 500,
    label: "ofd",
  };

  const processedNodes = new WeakMap();
  /** @type {Set<string>} magnet/ed2k/torrent 去重键（btih / ed2k hash / url） */
  const processedKeys = new Set();
  const scriptCache = new Map();

  let pageDomain = "";
  let scanTimer = 0;

  function magnetKey(url) {
    if (!url || typeof url !== "string") return "";
    const m = url.match(BTIH_REGEX);
    return m ? `magnet:${m[1].toLowerCase()}` : "";
  }

  function ed2kKey(url) {
    if (!url || typeof url !== "string") return "";
    const m = url.match(
      /ed2k:\/\/\|file\|[^|]+\|\d+\|([a-fA-F0-9]{32})\|/i
    );
    return m ? `ed2k:${m[1].toLowerCase()}` : "";
  }

  function linkDedupeKey(url, ruleType) {
    if (isMagnetLink(url) || (typeof url === "string" && url.includes("btih:"))) {
      return magnetKey(url) || `url:${url}`;
    }
    if (isEdLink(url) || (typeof url === "string" && url.startsWith("ed2k:"))) {
      return ed2kKey(url) || `url:${url}`;
    }
    if (ruleType === "torrent" || isTorrentLink(url)) {
      return `torrent:${String(url).split("#")[0]}`;
    }
    return `url:${url}`;
  }

  function hasButtonForKey(key, nearEl) {
    if (!key) return false;
    if (processedKeys.has(key)) return true;
    const root = nearEl?.closest?.("li, article, tr, .result, .search-item, div") ||
      nearEl?.parentElement ||
      document;
    try {
      const found = root.querySelector?.(`.${BTN_CLASS}[${BTN_KEY_ATTR}="${CSS.escape(key)}"]`);
      return Boolean(found);
    } catch {
      const all = (root.querySelectorAll?.(`.${BTN_CLASS}`) || []);
      for (const el of all) {
        if (el.getAttribute(BTN_KEY_ATTR) === key) return true;
      }
      return false;
    }
  }

  function claimKey(key) {
    if (!key || processedKeys.has(key)) return false;
    processedKeys.add(key);
    return true;
  }

  function getOrigin() {
    return String(GM_getValue(STORAGE_ORIGIN, "") || "")
      .trim()
      .replace(/\/+$/, "");
  }

  function getToken() {
    return String(GM_getValue(STORAGE_TOKEN, "") || "").trim();
  }

  function isConfigured() {
    return Boolean(getOrigin() && getToken());
  }

  function isHijackEnabled() {
    // 未写过配置时默认开启（面向手机）
    const v = GM_getValue(STORAGE_HIJACK, true);
    return v !== false && v !== 0 && v !== "0" && v !== "false";
  }

  const SETTINGS_HOST_ID = "offlineweb-ofd-settings-host";

  function closeSettingsPanel() {
    document.getElementById(SETTINGS_HOST_ID)?.remove();
  }

  function openSettingsPanel() {
    closeSettingsPanel();

    const host = document.createElement("div");
    host.id = SETTINGS_HOST_ID;
    host.style.cssText =
      "all:initial;position:fixed;inset:0;z-index:2147483647;font-family:system-ui,-apple-system,sans-serif;";
    const shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
        .backdrop {
          position: fixed; inset: 0;
          background: rgba(15, 23, 42, 0.55);
          display: flex; align-items: center; justify-content: center;
          padding: 16px;
        }
        .panel {
          width: min(420px, 100%);
          background: #fff;
          color: #0f172a;
          border-radius: 12px;
          box-shadow: 0 20px 50px rgba(0,0,0,.25);
          overflow: hidden;
        }
        .head {
          display: flex; align-items: center; justify-content: space-between;
          padding: 14px 16px;
          border-bottom: 1px solid #e2e8f0;
          background: #f8fafc;
        }
        .head h2 {
          margin: 0; font-size: 16px; font-weight: 650;
        }
        .close {
          border: none; background: transparent; cursor: pointer;
          font-size: 20px; line-height: 1; color: #64748b; padding: 4px 8px;
          border-radius: 6px;
        }
        .close:hover { background: #e2e8f0; color: #0f172a; }
        .body { padding: 16px; display: grid; gap: 12px; }
        label { display: grid; gap: 6px; font-size: 13px; font-weight: 600; color: #334155; }
        input {
          width: 100%; padding: 10px 12px; border: 1px solid #cbd5e1;
          border-radius: 8px; font-size: 14px; font-weight: 400; color: #0f172a;
          outline: none; background: #fff;
        }
        input:focus { border-color: #0078d7; box-shadow: 0 0 0 3px rgba(0,120,215,.15); }
        .hint { margin: 0; font-size: 12px; font-weight: 400; color: #64748b; line-height: 1.4; }
        .row { display: flex; gap: 8px; justify-content: flex-end; margin-top: 4px; }
        button.action {
          border: 1px solid #cbd5e1; background: #fff; color: #0f172a;
          border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 600;
          cursor: pointer;
        }
        button.action:hover { background: #f1f5f9; }
        button.action.primary {
          background: #0078d7; border-color: #0078d7; color: #fff;
        }
        button.action.primary:hover { background: #0066b8; }
        button.action.danger { color: #b91c1c; border-color: #fecaca; }
        .status {
          font-size: 12px; color: #64748b; padding: 8px 10px;
          background: #f8fafc; border-radius: 8px; border: 1px solid #e2e8f0;
        }
        .status.ok { color: #166534; background: #f0fdf4; border-color: #bbf7d0; }
        .status.bad { color: #991b1b; background: #fef2f2; border-color: #fecaca; }
        .secret-wrap { position: relative; }
        .secret-wrap input { padding-right: 64px; }
        .toggle {
          position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
          border: none; background: #f1f5f9; color: #475569; border-radius: 6px;
          font-size: 12px; padding: 4px 8px; cursor: pointer;
        }
        .check {
          display: flex; align-items: flex-start; gap: 10px;
          font-size: 13px; color: #334155; font-weight: 500; cursor: pointer;
        }
        .check input { width: 18px; height: 18px; margin-top: 1px; flex-shrink: 0; }
        .check span { line-height: 1.35; }
        .check small { display: block; font-weight: 400; color: #64748b; margin-top: 2px; }
      </style>
      <div class="backdrop" part="backdrop">
        <div class="panel" role="dialog" aria-modal="true" aria-labelledby="ow-title">
          <div class="head">
            <h2 id="ow-title">Offlineweb 配置</h2>
            <button type="button" class="close" aria-label="关闭">×</button>
          </div>
          <form class="body">
            <p class="hint">只需填写服务地址与 API Token（在 Offlineweb「设置」页复制）。配置保存在油猴本地。</p>
            <label>
              服务 URL
              <input name="origin" type="url" required placeholder="https://offline.example.com" autocomplete="off" spellcheck="false" />
            </label>
            <label>
              API Token
              <div class="secret-wrap">
                <input name="token" type="password" required placeholder="粘贴 API Token" autocomplete="off" spellcheck="false" />
                <button type="button" class="toggle" data-toggle>显示</button>
              </div>
            </label>
            <label class="check">
              <input name="hijack" type="checkbox" />
              <span>点击磁力 / ed2k 直接提交<small>默认开启（适合手机）；关闭后仅用 ofd 按钮</small></span>
            </label>
            <div class="status" data-status></div>
            <div class="row">
              <button type="button" class="action danger" data-clear>清除</button>
              <button type="button" class="action" data-cancel>取消</button>
              <button type="submit" class="action primary">保存</button>
            </div>
          </form>
        </div>
      </div>
    `;

    const form = shadow.querySelector("form");
    const originInput = shadow.querySelector('input[name="origin"]');
    const tokenInput = shadow.querySelector('input[name="token"]');
    const hijackInput = shadow.querySelector('input[name="hijack"]');
    const statusEl = shadow.querySelector("[data-status]");
    const toggleBtn = shadow.querySelector("[data-toggle]");

    originInput.value = getOrigin() || "https://offline.example.com";
    tokenInput.value = getToken();
    hijackInput.checked = isHijackEnabled();

    function setStatus(text, kind) {
      statusEl.textContent = text;
      statusEl.className = "status" + (kind ? ` ${kind}` : "");
    }

    if (isConfigured()) {
      const t = getToken();
      setStatus(
        `已配置 · Token ${t.slice(0, 4)}…${t.slice(-4)}（${t.length} 字符）`,
        "ok"
      );
    } else {
      setStatus("尚未配置，保存后即可使用 ofd 按钮", "bad");
    }

    function onKey(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeSettingsPanel();
      }
    }

    shadow.querySelector(".close").addEventListener("click", closeSettingsPanel);
    shadow.querySelector("[data-cancel]").addEventListener("click", closeSettingsPanel);
    shadow.querySelector(".backdrop").addEventListener("click", (e) => {
      if (e.target.classList.contains("backdrop")) closeSettingsPanel();
    });
    toggleBtn.addEventListener("click", () => {
      const show = tokenInput.type === "password";
      tokenInput.type = show ? "text" : "password";
      toggleBtn.textContent = show ? "隐藏" : "显示";
    });
    shadow.querySelector("[data-clear]").addEventListener("click", () => {
      GM_setValue(STORAGE_ORIGIN, "");
      GM_setValue(STORAGE_TOKEN, "");
      originInput.value = "https://offline.example.com";
      tokenInput.value = "";
      setStatus("已清除本地配置", "bad");
      showToast("已清除 Offlineweb 配置", "success");
      ensureSettingsFab();
    });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const origin = originInput.value.trim().replace(/\/+$/, "");
      const token = tokenInput.value.trim();
      if (!origin) {
        setStatus("请填写服务 URL", "bad");
        originInput.focus();
        return;
      }
      if (!/^https?:\/\//i.test(origin)) {
        setStatus("URL 须以 http:// 或 https:// 开头", "bad");
        originInput.focus();
        return;
      }
      if (!token) {
        setStatus("请填写 API Token", "bad");
        tokenInput.focus();
        return;
      }
      GM_setValue(STORAGE_ORIGIN, origin);
      GM_setValue(STORAGE_TOKEN, token);
      GM_setValue(STORAGE_HIJACK, Boolean(hijackInput.checked));
      removeSettingsFab();
      setStatus("已保存", "ok");
      showToast("已保存 Offlineweb 配置", "success");
      setTimeout(closeSettingsPanel, 250);
    });

    document.addEventListener("keydown", onKey, true);
    const obs = new MutationObserver(() => {
      if (!document.getElementById(SETTINGS_HOST_ID)) {
        document.removeEventListener("keydown", onKey, true);
        obs.disconnect();
      }
    });
    obs.observe(document.documentElement, { childList: true, subtree: true });

    document.documentElement.appendChild(host);
    originInput.focus();
    originInput.select();
  }

  GM_registerMenuCommand("ofd 设置", openSettingsPanel);

  const FAB_HOST_ID = "offlineweb-ofd-fab-host";

  function removeSettingsFab() {
    document.getElementById(FAB_HOST_ID)?.remove();
  }

  /** 仅未配置时显示浮动入口（Stay 难找菜单）；已配置则不占页面 */
  function ensureSettingsFab() {
    if (isConfigured()) {
      removeSettingsFab();
      return;
    }
    if (document.getElementById(FAB_HOST_ID)) return;

    const host = document.createElement("div");
    host.id = FAB_HOST_ID;
    host.style.cssText =
      "all:initial;position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom,0px));z-index:2147483645;";
    const shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        button {
          font-family: system-ui, -apple-system, sans-serif;
          border: none;
          border-radius: 999px;
          padding: 10px 14px;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.02em;
          color: #fff;
          background: #c2410c;
          box-shadow: 0 6px 18px rgba(0,0,0,.28);
          cursor: pointer;
          -webkit-tap-highlight-color: transparent;
          animation: pulse 1.6s ease-in-out infinite;
        }
        @keyframes pulse {
          0%, 100% { transform: scale(1); }
          50% { transform: scale(1.04); }
        }
      </style>
      <button type="button" title="ofd 配置">ofd 配置</button>
    `;
    const btn = shadow.querySelector("button");
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      openSettingsPanel();
    });
    document.documentElement.appendChild(host);
  }

  function isMagnetLink(url) {
    return typeof url === "string" && url.startsWith("magnet:?xt=urn:btih:");
  }

  function isTorrentLink(url) {
    return typeof url === "string" && TORRENT_REGEX.test(url);
  }

  function isEdLink(url) {
    return (
      typeof url === "string" &&
      url.startsWith("ed2k://") &&
      ED2K_REGEX.test(url)
    );
  }

  function enhanceMagnetLink(text) {
    if (!text || typeof text !== "string") return text;
    if (text.startsWith("magnet:?xt=urn:btih:")) return text;
    if (/^[a-zA-Z0-9]{32,40}$/.test(text)) {
      return `magnet:?xt=urn:btih:${text}`;
    }
    return text;
  }

  function extractMagnetLinks(text) {
    if (!text || typeof text !== "string") return [];
    const matches = text.match(MAGNET_REGEX);
    return matches ? [...new Set(matches)] : [];
  }

  function extractEd2kLinks(text) {
    if (!text || typeof text !== "string") return [];
    const matches = text.match(ED2K_TEXT_REGEX);
    return matches ? [...new Set(matches)] : [];
  }

  function extractPageDomain() {
    try {
      let hostname = window.location.hostname;
      if (hostname.startsWith("www.")) hostname = hostname.slice(4);
      return hostname;
    } catch {
      return "";
    }
  }

  function isDomainWhitelisted(domain, whitelist) {
    if (!domain) return false;
    return whitelist.some((w) => {
      if (domain === w) return true;
      if (domain.endsWith("." + w)) return true;
      return false;
    });
  }

  function isUrlMatchingRules(url, rules) {
    if (!url || !rules || !rules.length) return false;
    return rules.some((rule) => {
      const match = typeof rule === "string" ? rule.trim() : "";
      return match && url.includes(match);
    });
  }

  function parseIncludeNeedles(source) {
    const needles = [];
    const re = /url\.includes\(\s*(['"])(.*?)\1\s*\)/g;
    let m;
    while ((m = re.exec(source)) !== null) {
      if (m[2]) needles.push(m[2]);
    }
    return needles;
  }

  function parseMatchRegex(source) {
    const m = source.match(/\.match\(\s*\/([\s\S]*?)\/([gimsuy]*)\s*\)/);
    if (!m) return null;
    try {
      // eslint-disable-next-line no-new
      new RegExp(m[1], m[2] || "");
      return { pattern: m[1], flags: m[2] || "" };
    } catch {
      return null;
    }
  }

  function compileSiteScript(code) {
    const source = typeof code === "string" ? code.trim() : "";
    if (!source) return { match: null, extract: null };
    if (scriptCache.has(source)) return scriptCache.get(source);

    const needles = parseIncludeNeedles(source);
    const regexInfo = parseMatchRegex(source);
    const useAtob = /\batob\s*\(/.test(source);

    let matchFn = null;
    if (needles.length > 0) {
      matchFn = (url) =>
        typeof url === "string" &&
        needles.some((needle) => url.includes(needle));
    }

    let extractFn = null;
    if (regexInfo) {
      const re = new RegExp(regexInfo.pattern, regexInfo.flags);
      extractFn = (html) => {
        const hit = String(html || "").match(re);
        if (!hit || hit[1] == null || hit[1] === "") return null;
        let value = hit[1];
        if (useAtob) {
          try {
            value = atob(value);
          } catch {
            return null;
          }
        }
        return value;
      };
    }

    const api = { match: matchFn, extract: extractFn };
    scriptCache.set(source, api);
    return api;
  }

  function findSiteScript(domain, rules) {
    const scripts = (rules && rules.siteScripts) || {};
    if (!domain) return null;
    if (scripts[domain]) return { domain, code: scripts[domain] };
    for (const site of Object.keys(scripts)) {
      if (site === "*") continue;
      if (domain === site || domain.endsWith("." + site)) {
        return { domain: site, code: scripts[site] };
      }
    }
    if (scripts["*"]) return { domain: "*", code: scripts["*"] };
    return null;
  }

  function normalizeExtractedLink(value) {
    if (value == null) return null;
    let link = String(value).trim();
    if (!link) return null;
    link = enhanceMagnetLink(link);
    if (isMagnetLink(link) || isEdLink(link)) return link;
    if (link.startsWith("magnet:") || link.startsWith("ed2k://")) return link;
    return null;
  }

  function shouldProcessUrl(url, domain, rules) {
    if (isDomainWhitelisted(domain, rules.whitelist || [])) {
      return { shouldProcess: false, ruleType: "whitelist", viaScript: false };
    }

    const scriptInfo = findSiteScript(domain, rules);
    const scriptApi = scriptInfo ? compileSiteScript(scriptInfo.code) : null;
    if (scriptApi && typeof scriptApi.match === "function") {
      try {
        if (scriptApi.match(url)) {
          return {
            shouldProcess: true,
            ruleType: "siteScript",
            viaScript: true,
            scriptApi,
          };
        }
      } catch (e) {
        console.warn("[Offlineweb] site script match failed", e);
      }
    }

    const siteRules = rules.siteRules || {};
    for (const site of Object.keys(siteRules)) {
      if (site === "*") continue;
      if (domain === site || domain.endsWith("." + site)) {
        if (isUrlMatchingRules(url, siteRules[site])) {
          return {
            shouldProcess: true,
            ruleType: "siteRule",
            viaScript: false,
          };
        }
      }
    }
    if (siteRules["*"] && isUrlMatchingRules(url, siteRules["*"])) {
      return { shouldProcess: true, ruleType: "siteRule", viaScript: false };
    }

    return { shouldProcess: false, ruleType: null, viaScript: false };
  }

  function checkLinkAgainstRules(url) {
    if (isMagnetLink(url)) {
      return { shouldProcess: true, ruleType: "magnet", viaScript: false };
    }
    if (isTorrentLink(url)) {
      return { shouldProcess: true, ruleType: "torrent", viaScript: false };
    }
    if (isEdLink(url)) {
      return { shouldProcess: true, ruleType: "ed2k", viaScript: false };
    }
    return shouldProcessUrl(url, pageDomain, DEFAULT_RULES);
  }

  function showToast(message, type = "default", duration = 3000) {
    let box = document.getElementById("offlineweb-toast-container");
    if (!box) {
      box = document.createElement("div");
      box.id = "offlineweb-toast-container";
      box.style.cssText =
        "position:fixed;bottom:30px;left:50%;transform:translateX(-50%);z-index:2147483646;display:flex;flex-direction:column;align-items:center;pointer-events:none;";
      document.body.appendChild(box);
    }
    let bg = "rgba(50,50,50,0.9)";
    if (type === "success") bg = config.successColor;
    if (type === "error") bg = config.errorColor;
    const toast = document.createElement("div");
    toast.style.cssText = `background:${bg};color:#fff;padding:8px 16px;border-radius:4px;margin-top:10px;max-width:420px;text-align:center;box-shadow:0 2px 5px rgba(0,0,0,.3);font-size:14px;opacity:0;transition:opacity .3s;`;
    toast.textContent = message;
    box.appendChild(toast);
    requestAnimationFrame(() => {
      toast.style.opacity = "1";
    });
    setTimeout(() => {
      toast.style.opacity = "0";
      setTimeout(() => toast.remove(), 300);
    }, duration);
  }

  function gmRequest(opts) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        ...opts,
        onload: (res) => resolve(res),
        onerror: (err) => reject(err || new Error("network_error")),
        ontimeout: () => reject(new Error("timeout")),
      });
    });
  }

  async function postTaskUrl(url) {
    const origin = getOrigin();
    const token = getToken();
    const res = await gmRequest({
      method: "POST",
      url: `${origin}/api/v1/tasks`,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      data: JSON.stringify({ url }),
      timeout: 60000,
    });
    let body = {};
    try {
      body = JSON.parse(res.responseText || "{}");
    } catch {
      body = {};
    }
    return { status: res.status, body };
  }

  /**
   * Stay/iOS GM_xmlhttpRequest often cannot send real multipart (still
   * invalid_multipart). Convert torrent → magnet locally, then use JSON
   * POST /api/v1/tasks (same as magnet links).
   */
  function torrentInfoHashHex(buf) {
    const u8 =
      buf instanceof Uint8Array
        ? buf
        : buf instanceof ArrayBuffer
          ? new Uint8Array(buf)
          : new Uint8Array(buf || []);
    if (!u8.length || u8[0] !== 0x64) throw new Error("invalid_torrent");

    let i = 1; // skip root 'd'

    function readBytes() {
      const start = i;
      while (i < u8.length && u8[i] !== 0x3a) i++;
      if (i >= u8.length) throw new Error("invalid_torrent");
      const len = Number(new TextDecoder().decode(u8.subarray(start, i)));
      if (!Number.isInteger(len) || len < 0) throw new Error("invalid_torrent");
      i++; // ':'
      const end = i + len;
      if (end > u8.length) throw new Error("invalid_torrent");
      const bytes = u8.subarray(i, end);
      i = end;
      return bytes;
    }

    function skipValue() {
      if (i >= u8.length) throw new Error("invalid_torrent");
      const c = u8[i];
      if (c === 0x69) {
        i++;
        while (i < u8.length && u8[i] !== 0x65) i++;
        if (i >= u8.length) throw new Error("invalid_torrent");
        i++;
        return;
      }
      if (c === 0x6c || c === 0x64) {
        i++;
        while (i < u8.length && u8[i] !== 0x65) {
          if (c === 0x64) readBytes();
          skipValue();
        }
        if (i >= u8.length) throw new Error("invalid_torrent");
        i++;
        return;
      }
      if (c >= 0x30 && c <= 0x39) {
        readBytes();
        return;
      }
      throw new Error("invalid_torrent");
    }

    let infoStart = -1;
    let infoEnd = -1;
    while (i < u8.length && u8[i] !== 0x65) {
      const key = new TextDecoder().decode(readBytes());
      const start = i;
      skipValue();
      if (key === "info") {
        infoStart = start;
        infoEnd = i;
      }
    }
    if (infoStart < 0 || u8[infoStart] !== 0x64) {
      throw new Error("invalid_torrent");
    }
    return crypto.subtle.digest("SHA-1", u8.subarray(infoStart, infoEnd)).then(
      (digest) =>
        Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("")
    );
  }

  async function torrentToMagnet(bytes) {
    const hex = await torrentInfoHashHex(bytes);
    return `magnet:?xt=urn:btih:${hex}`;
  }

  async function postTorrentBytes(bytes, _filename) {
    // Prefer JSON magnet path — reliable on Stay/iPhone (no multipart).
    try {
      const magnet = await torrentToMagnet(bytes);
      return await postTaskUrl(magnet);
    } catch (err) {
      return {
        status: 400,
        body: {
          error:
            err && err.message === "invalid_torrent"
              ? "invalid_torrent"
              : "torrent_convert_failed",
        },
      };
    }
  }

  function looksLikeTorrent(buffer) {
    if (!buffer || buffer.byteLength < 2) return false;
    const u8 = new Uint8Array(buffer);
    // bencode dict starts with 'd'
    return u8[0] === 0x64;
  }

  async function fetchAsArrayBuffer(url) {
    try {
      const cacheBypass = `_nocache=${Date.now()}`;
      const fetchUrl = url.includes("?")
        ? `${url}&${cacheBypass}`
        : `${url}?${cacheBypass}`;
      const resp = await fetch(fetchUrl, {
        credentials: "include",
        cache: "no-cache",
      });
      if (!resp.ok) throw new Error(`http_${resp.status}`);
      return await resp.arrayBuffer();
    } catch (e) {
      // Cross-origin fallback via GM
      const res = await gmRequest({
        method: "GET",
        url,
        responseType: "arraybuffer",
        timeout: 60000,
      });
      if (res.status < 200 || res.status >= 300) {
        throw new Error(`http_${res.status}`);
      }
      return res.response;
    }
  }

  async function fetchAsText(url) {
    const buf = await fetchAsArrayBuffer(url);
    return new TextDecoder("utf-8").decode(buf || new ArrayBuffer(0));
  }

  function mapApiResult(status, body) {
    if (status === 200 && body && body.ok) {
      return { success: true, message: "已提交到 Offlineweb" };
    }
    if (status === 422 || body?.error === "captcha_required") {
      const verify = body?.verify_url;
      if (verify) {
        try {
          window.open(verify, "_blank", "noopener");
        } catch {
          /* ignore */
        }
      }
      return {
        success: false,
        message: "网盘需要验证码，已尝试打开验证页",
        needVerification: true,
      };
    }
    if (status === 401) {
      return { success: false, message: "Token 无效或已禁用，请重新配置" };
    }
    if (status === 503) {
      return {
        success: false,
        message: body?.error || "服务端 Cookie 未配置/无效",
      };
    }
    const err = body?.error || `http_${status}`;
    const taskExists =
      typeof err === "string" &&
      (err.includes("存在") || err.includes("exist"));
    return {
      success: false,
      message: err,
      taskExists,
    };
  }

  async function sendDirectLink(url) {
    const { status, body } = await postTaskUrl(url);
    return mapApiResult(status, body);
  }

  /** 在用户手势内复制；优先 Clipboard API，失败则 fallback */
  async function copyTextToClipboard(text) {
    const value = String(text || "");
    if (!value) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(value);
        return true;
      }
    } catch {
      /* fall through */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = value;
      ta.setAttribute("readonly", "");
      ta.style.cssText =
        "position:fixed;left:-9999px;top:0;opacity:0;pointer-events:none;";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, value.length);
      const ok = document.execCommand("copy");
      ta.remove();
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  /** 正在劫持提交的链接，防连点重复打 API */
  const hijackInFlight = new Set();

  function installMagnetHijack() {
    if (window.__OFFLINEWEB_OFD_HIJACK__) return;
    window.__OFFLINEWEB_OFD_HIJACK__ = true;

    document.addEventListener(
      "click",
      (e) => {
        if (!isHijackEnabled()) return;
        // 只处理主按键；忽略 ofd 按钮自身
        if (e.button != null && e.button !== 0) return;
        const path = typeof e.composedPath === "function" ? e.composedPath() : [];
        if (
          path.some(
            (n) =>
              n &&
              n.nodeType === 1 &&
              n.classList &&
              n.classList.contains(BTN_CLASS)
          )
        ) {
          return;
        }
        const t = e.target;
        if (!(t instanceof Element) && !(t && t.parentElement)) return;
        const el = t instanceof Element ? t : t.parentElement;
        const a = el.closest?.("a[href]");
        if (!a || a.classList?.contains(BTN_CLASS)) return;

        const href = String(a.href || "");
        if (!isMagnetLink(href) && !isEdLink(href)) return;

        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === "function") {
          e.stopImmediatePropagation();
        }

        // 先复制（仍在点击手势内，iOS 更稳），再提交离线
        const copiedPromise = copyTextToClipboard(href);

        if (!isConfigured()) {
          void copiedPromise.then((copied) => {
            openSettingsPanel();
            showToast(
              copied ? "链接已复制，请先填写 URL 与 Token" : "请先填写 URL 与 Token",
              "error"
            );
          });
          return;
        }

        const key = linkDedupeKey(href, isEdLink(href) ? "ed2k" : "magnet");
        if (key && hijackInFlight.has(key)) {
          showToast("正在提交…", "default");
          return;
        }
        if (key) hijackInFlight.add(key);

        showToast("正在提交到 Offlineweb…", "default");
        void Promise.all([sendDirectLink(href), copiedPromise])
          .then(([result, copied]) => {
            if (result.success) {
              showToast(
                copied
                  ? (result.message || "已提交") + " · 链接已复制"
                  : result.message || "已提交",
                "success"
              );
            } else {
              showToast(
                copied
                  ? (result.message || "提交失败") + " · 链接已复制"
                  : result.message || "提交失败",
                "error"
              );
            }
          })
          .catch((err) => {
            showToast("提交出错: " + (err?.message || String(err)), "error");
          })
          .finally(() => {
            if (key) hijackInFlight.delete(key);
          });
      },
      true
    );
  }

  async function processTorrentUrl(torrentUrl) {
    const buf = await fetchAsArrayBuffer(torrentUrl);
    if (!looksLikeTorrent(buf)) {
      return {
        success: false,
        message: "文件不是有效的种子",
        invalidTorrent: true,
      };
    }
    const name =
      torrentUrl.split("/").pop()?.split("?")[0] || "download.torrent";
    const { status, body } = await postTorrentBytes(buf, name);
    return mapApiResult(status, body);
  }

  async function processIndirectLink(url, check) {
    showToast("正在分析链接…", "default");

    // 识别脚本：拉 HTML → extract → 提交 magnet/ed2k
    if (check.viaScript && check.scriptApi) {
      const html = await fetchAsText(url);
      const raw =
        typeof check.scriptApi.extract === "function"
          ? check.scriptApi.extract(html, url)
          : null;
      const link = normalizeExtractedLink(raw);
      if (!link) {
        return {
          success: false,
          message: "识别脚本未能提取有效磁力/ed2k",
          extractFailed: true,
        };
      }
      return sendDirectLink(link);
    }

    // 站点规则 / .torrent：先当下种子，否则从页面抽 magnet/ed2k
    const buf = await fetchAsArrayBuffer(url);
    if (looksLikeTorrent(buf) || isTorrentLink(url)) {
      if (!looksLikeTorrent(buf)) {
        return {
          success: false,
          message: "文件不是有效的种子",
          invalidTorrent: true,
        };
      }
      const name =
        url.split("/").pop()?.split("?")[0] || "download.torrent";
      const { status, body } = await postTorrentBytes(buf, name);
      return mapApiResult(status, body);
    }

    const html = new TextDecoder("utf-8").decode(buf);
    const magnets = extractMagnetLinks(html);
    if (magnets.length) {
      return sendDirectLink(enhanceMagnetLink(magnets[0]));
    }
    const ed2ks = extractEd2kLinks(html);
    if (ed2ks.length) {
      return sendDirectLink(ed2ks[0]);
    }
    return {
      success: false,
      message: "未能从页面提取磁力/ed2k/种子",
      extractFailed: true,
    };
  }

  function buttonBaseStyle(color) {
    // 与 115 Plus `buttonStyle` 同结构：小圆角蓝底 + 白字图标
    return [
      "display:inline-flex",
      "align-items:center",
      "margin-left:5px",
      "padding:2px 6px",
      `background-color:${color}`,
      "color:#fff",
      "border:none",
      "border-radius:3px",
      "font-size:12px",
      "font-weight:500",
      "line-height:1",
      "cursor:pointer",
      "text-decoration:none",
      "vertical-align:middle",
      "white-space:nowrap",
      "box-sizing:border-box",
    ].join(";");
  }

  const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="white" style="margin-right:3px;flex-shrink:0"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>`;

  function createSendButton(url, ruleType, key) {
    const button = document.createElement("a");
    button.href = "#";
    button.className = BTN_CLASS;
    button.title = "点击提交 · 长按打开 ofd 设置";
    if (key) button.setAttribute(BTN_KEY_ATTR, key);

    const configured = isConfigured();
    const color = !configured
      ? config.disabledColor
      : ruleType === "siteRule" ||
          ruleType === "siteScript" ||
          ruleType === "customRule"
        ? config.customRuleColor
        : config.buttonColor;

    button.setAttribute("style", buttonBaseStyle(color));
    button.innerHTML = `${iconSvg}${config.label}`;
    button.dataset.linkType = ruleType || "default";
    button.dataset.url = url;

    // 长按打开设置（已配置后无常驻 FAB，改设置靠这个 / 油猴菜单）
    let pressTimer = null;
    let longPressed = false;
    const clearPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
    };
    button.addEventListener("pointerdown", (e) => {
      if (e.button != null && e.button !== 0) return;
      longPressed = false;
      clearPress();
      pressTimer = setTimeout(() => {
        pressTimer = null;
        longPressed = true;
        openSettingsPanel();
        showToast("已打开 ofd 设置", "success");
      }, 550);
    });
    button.addEventListener("pointerup", clearPress);
    button.addEventListener("pointerleave", clearPress);
    button.addEventListener("pointercancel", clearPress);
    button.addEventListener("click", (e) => {
      if (longPressed) {
        e.preventDefault();
        e.stopPropagation();
        longPressed = false;
        return;
      }
      void handleButtonClick(e, url, ruleType);
    });
    return button;
  }

  /** 尝试插入按钮；同一 btih/key 只成功一次 */
  function tryInsertButton(url, ruleType, insert) {
    const key = linkDedupeKey(url, ruleType);
    if (!key || hasButtonForKey(key)) return false;
    if (!claimKey(key)) return false;
    const button = createSendButton(url, ruleType, key);
    insert(button);
    return true;
  }

  async function handleButtonClick(e, url, ruleType) {
    e.preventDefault();
    e.stopPropagation();
    const button = e.currentTarget;
    const originalText = button.innerHTML;
    const originalColor = button.style.backgroundColor;

    if (!isConfigured()) {
      openSettingsPanel();
      showToast("请先在设置面板填写 URL 与 Token", "error");
      return;
    }

    button.innerHTML = "提交中…";
    button.style.backgroundColor = "#666";

    try {
      let result;
      if (isMagnetLink(url) || isEdLink(url)) {
        result = await sendDirectLink(url);
      } else if (isTorrentLink(url) && ruleType === "torrent") {
        result = await processTorrentUrl(url);
      } else {
        const check = checkLinkAgainstRules(url);
        if (check.viaScript) {
          const scriptInfo = findSiteScript(pageDomain, DEFAULT_RULES);
          check.scriptApi = scriptInfo
            ? compileSiteScript(scriptInfo.code)
            : null;
        }
        result = await processIndirectLink(url, check);
      }

      if (result.success) {
        button.innerHTML = "已发送 ✓";
        button.style.backgroundColor = config.successColor;
        showToast(result.message || "已提交", "success");
      } else {
        button.innerHTML = "失败 ✗";
        button.style.backgroundColor = result.taskExists
          ? config.uncertainColor
          : config.errorColor;
        showToast(result.message || "提交失败", "error");
      }
    } catch (err) {
      button.innerHTML = "出错 ⚠";
      button.style.backgroundColor = config.errorColor;
      showToast("处理出错: " + (err?.message || String(err)), "error");
    }

    setTimeout(() => {
      try {
        if (button && button.parentNode) {
          button.innerHTML = originalText;
          button.style.backgroundColor = originalColor;
        }
      } catch {
        /* ignore */
      }
    }, 3000);
  }

  function detectLinks() {
    const links = document.querySelectorAll("a[href]");
    links.forEach((link) => {
      const href = link.href;
      if (!href) return;
      const check = checkLinkAgainstRules(href);
      if (!check.shouldProcess) return;
      const ruleType =
        check.ruleType === "siteRule" || check.ruleType === "siteScript"
          ? "customRule"
          : check.ruleType;
      const key = linkDedupeKey(href, ruleType);
      if (hasButtonForKey(key, link)) return;
      if (
        link.nextElementSibling?.classList?.contains(BTN_CLASS) ||
        link.querySelector?.(`.${BTN_CLASS}`)
      ) {
        claimKey(key);
        return;
      }
      tryInsertButton(href, ruleType, (button) => {
        link.parentNode.insertBefore(button, link.nextSibling);
      });
    });
  }

  const TEXT_HOSTS = new Set([
    "SPAN",
    "DIV",
    "P",
    "LI",
    "TD",
    "DD",
    "DT",
    "H1",
    "H2",
    "H3",
    "H4",
    "H5",
    "H6",
    "LABEL",
  ]);

  function scanTextNodes(node) {
    if (processedNodes.has(node)) return;
    processedNodes.set(node, true);

    if (
      node.nodeName === "SCRIPT" ||
      node.nodeName === "STYLE" ||
      node.nodeName === "NOSCRIPT" ||
      node.nodeName === "IFRAME"
    ) {
      return;
    }

    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.nodeValue;
      const parentNode = node.parentNode;
      if (!parentNode || !text) return;

      // 已在 <a href=magnet|ed2k> 内：由 detectLinks 负责
      if (
        parentNode.nodeName === "A" &&
        (isMagnetLink(parentNode.href) || isEdLink(parentNode.href))
      ) {
        return;
      }
      if (!TEXT_HOSTS.has(parentNode.nodeName)) return;

      const magnetMatches = extractMagnetLinks(text);
      if (magnetMatches.length > 0) {
        const magnetLink = enhanceMagnetLink(magnetMatches[0]);
        tryInsertButton(magnetLink, "magnet", (button) => {
          parentNode.appendChild(button);
        });
      }

      const ed2kMatches = extractEd2kLinks(text);
      if (ed2kMatches.length > 0) {
        tryInsertButton(ed2kMatches[0], "ed2k", (button) => {
          parentNode.appendChild(button);
        });
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      for (const attr of node.attributes || []) {
        if (attr.name.startsWith("data-") && typeof attr.value === "string") {
          const matches = extractMagnetLinks(attr.value);
          if (matches.length > 0) {
            const magnetLink = enhanceMagnetLink(matches[0]);
            tryInsertButton(magnetLink, "magnet", (button) => {
              node.appendChild(button);
            });
          }
        }
      }
      for (const child of node.childNodes) {
        scanTextNodes(child);
      }
    }
  }

  /** 若仍出现重复 ofd（双脚本竞态），只留第一个 */
  function dedupeDomButtons() {
    const seen = new Set();
    document.querySelectorAll(`.${BTN_CLASS}[${BTN_KEY_ATTR}]`).forEach((btn) => {
      const k = btn.getAttribute(BTN_KEY_ATTR);
      if (!k) return;
      if (seen.has(k)) {
        btn.remove();
        return;
      }
      seen.add(k);
      processedKeys.add(k);
    });
  }

  function detectAll() {
    detectLinks();
    if (document.body) scanTextNodes(document.body);
    dedupeDomButtons();
  }

  function scheduleScan() {
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      try {
        detectAll();
      } catch (e) {
        console.error("[Offlineweb] scan failed", e);
      }
    }, config.triggerDelay);
  }

  function main() {
    pageDomain = extractPageDomain();
    // 跳过 115；若已配置 Offlineweb，也跳过该服务站本身
    try {
      const configuredHost = getOrigin()
        ? new URL(getOrigin()).hostname.replace(/^www\./, "")
        : "";
      if (
        pageDomain === "115.com" ||
        pageDomain.endsWith(".115.com") ||
        (configuredHost &&
          (pageDomain === configuredHost ||
            pageDomain.endsWith("." + configuredHost)))
      ) {
        return;
      }
    } catch {
      /* ignore bad origin */
    }

    scheduleScan();
    installMagnetHijack();

    try {
      const observer = new MutationObserver((mutations) => {
        const shouldScan = mutations.some((m) => {
          if (
            m.type === "attributes" &&
            (m.attributeName?.startsWith("data-") ||
              m.attributeName === "href")
          ) {
            return true;
          }
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1 && n.nodeType !== 3) continue;
            // 忽略我们自己插入的 ofd 按钮，避免触发二次扫描竞态
            if (
              n.nodeType === 1 &&
              (n.classList?.contains(BTN_CLASS) ||
                n.querySelector?.(`.${BTN_CLASS}`))
            ) {
              continue;
            }
            return true;
          }
          return false;
        });
        if (shouldScan) scheduleScan();
      });
      observer.observe(document.documentElement || document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href"],
      });
    } catch (e) {
      console.error("[Offlineweb] MutationObserver failed", e);
    }

    ensureSettingsFab();
    if (!isConfigured()) {
      console.info(
        "[ofd] 尚未配置。点右下角「ofd 配置」，或 Stay/油猴菜单「ofd 设置」"
      );
      // Stay/iOS 不容易找到菜单：未配置时自动弹出一次设置面板
      setTimeout(() => {
        if (!isConfigured() && !document.getElementById(SETTINGS_HOST_ID)) {
          openSettingsPanel();
        }
      }, 600);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", main);
  } else {
    main();
  }
})();
