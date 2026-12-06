// ==UserScript==
// @name         Offlineweb 一键离线
// @namespace    https://github.com/example/offlineweb
// @version      1.0.1
// @description  识别网页磁力 / ed2k / 种子 / 站点规则链接，一键提交到 Offlineweb（Bearer Token）
// @author       offlineweb
// @match        *://*/*
// @exclude      *://offline.example.com/*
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
 */
(function () {
  "use strict";

  const STORAGE_ORIGIN = "offlineweb_origin";
  const STORAGE_TOKEN = "offlineweb_token";
  const BTN_CLASS = "send-to-offlineweb-button";

  const MAGNET_REGEX =
    /magnet:\?xt=urn:btih:[a-zA-Z0-9]{32,40}(&[^=]+=[^&]*)*?/gi;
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
  const processedMagnetLinks = new Set();
  const processedEd2kLinks = new Set();
  const processedLinks = new Set();
  const scriptCache = new Map();

  let pageDomain = "";
  let scanTimer = 0;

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

  function promptConfig() {
    const curOrigin = getOrigin();
    const nextOrigin = window.prompt(
      "Offlineweb 服务地址（例如 https://offline.example.com）",
      curOrigin || "https://offline.example.com"
    );
    if (nextOrigin == null) return;
    const trimmed = nextOrigin.trim().replace(/\/+$/, "");
    if (!trimmed) {
      showToast("地址不能为空", "error");
      return;
    }
    GM_setValue(STORAGE_ORIGIN, trimmed);

    const curToken = getToken();
    const nextToken = window.prompt(
      "API Token（设置页复制）",
      curToken || ""
    );
    if (nextToken == null) return;
    const tok = nextToken.trim();
    if (!tok) {
      showToast("Token 不能为空", "error");
      return;
    }
    GM_setValue(STORAGE_TOKEN, tok);
    showToast("已保存 Offlineweb 配置", "success");
  }

  GM_registerMenuCommand("配置 Offlineweb（URL + Token）", promptConfig);
  GM_registerMenuCommand("查看当前配置", () => {
    const o = getOrigin() || "（未设置）";
    const t = getToken();
    const masked = t
      ? `${t.slice(0, 4)}…${t.slice(-4)}（${t.length} 字符）`
      : "（未设置）";
    window.alert(`URL: ${o}\nToken: ${masked}`);
  });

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

  async function postTorrentBytes(bytes, filename) {
    const origin = getOrigin();
    const token = getToken();
    const form = new FormData();
    form.append(
      "file",
      new Blob([bytes], { type: "application/x-bittorrent" }),
      filename || "download.torrent"
    );
    const res = await gmRequest({
      method: "POST",
      url: `${origin}/api/v1/tasks/torrent`,
      headers: {
        Authorization: `Bearer ${token}`,
      },
      data: form,
      timeout: 90000,
    });
    let body = {};
    try {
      body = JSON.parse(res.responseText || "{}");
    } catch {
      body = {};
    }
    return { status: res.status, body };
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

  function createSendButton(url, ruleType) {
    const button = document.createElement("a");
    button.href = "#";
    button.className = BTN_CLASS;
    button.title = "提交到 Offlineweb";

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

    button.addEventListener("click", (e) => {
      void handleButtonClick(e, url, ruleType);
    });
    return button;
  }

  async function handleButtonClick(e, url, ruleType) {
    e.preventDefault();
    e.stopPropagation();
    const button = e.currentTarget;
    const originalText = button.innerHTML;
    const originalColor = button.style.backgroundColor;

    if (!isConfigured()) {
      promptConfig();
      if (!isConfigured()) {
        showToast("请先配置 Offlineweb URL 与 Token", "error");
        return;
      }
      button.style.backgroundColor = config.buttonColor;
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

  function markProcessedDirectLink(href) {
    if (isMagnetLink(href)) processedMagnetLinks.add(enhanceMagnetLink(href));
    if (isEdLink(href)) processedEd2kLinks.add(href);
  }

  function detectLinks() {
    const links = document.querySelectorAll("a[href]");
    links.forEach((link) => {
      const href = link.href;
      if (!href) return;
      const check = checkLinkAgainstRules(href);
      if (!check.shouldProcess) return;
      if (processedLinks.has(href)) return;
      processedLinks.add(href);
      markProcessedDirectLink(href);
      // 已有 ofd / 勿插在链接内部重复
      if (
        link.parentNode?.querySelector?.(`.${BTN_CLASS}`) ||
        link.nextElementSibling?.classList?.contains(BTN_CLASS) ||
        link.querySelector?.(`.${BTN_CLASS}`)
      ) {
        return;
      }
      const button = createSendButton(
        href,
        check.ruleType === "siteRule" || check.ruleType === "siteScript"
          ? "customRule"
          : check.ruleType
      );
      link.parentNode.insertBefore(button, link.nextSibling);
    });
  }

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

      // 已在 <a href=magnet|ed2k> 内：由 detectLinks 插按钮，避免双按钮
      if (
        parentNode.nodeName === "A" &&
        (isMagnetLink(parentNode.href) || isEdLink(parentNode.href))
      ) {
        return;
      }

      const magnetMatches = extractMagnetLinks(text);
      if (magnetMatches.length > 0) {
        const parentHasButton =
          Array.from(parentNode.children || []).some((child) =>
            child.classList?.contains(BTN_CLASS)
          ) ||
          parentNode.nextElementSibling?.classList?.contains(BTN_CLASS);
        if (!parentHasButton) {
          const magnetLink = enhanceMagnetLink(magnetMatches[0]);
          if (!processedMagnetLinks.has(magnetLink)) {
            processedMagnetLinks.add(magnetLink);
            const button = createSendButton(magnetLink, "magnet");
            if (
              [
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
              ].includes(parentNode.nodeName)
            ) {
              parentNode.appendChild(button);
            }
          }
        }
      }

      const ed2kMatches = extractEd2kLinks(text);
      if (ed2kMatches.length > 0) {
        const parentHasButton =
          Array.from(parentNode.children || []).some((child) =>
            child.classList?.contains(BTN_CLASS)
          ) ||
          parentNode.nextElementSibling?.classList?.contains(BTN_CLASS);
        if (!parentHasButton) {
          const ed2kLink = ed2kMatches[0];
          if (!processedEd2kLinks.has(ed2kLink)) {
            processedEd2kLinks.add(ed2kLink);
            const button = createSendButton(ed2kLink, "ed2k");
            if (
              [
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
              ].includes(parentNode.nodeName)
            ) {
              parentNode.appendChild(button);
            }
          }
        }
      }
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      for (const attr of node.attributes || []) {
        if (attr.name.startsWith("data-") && typeof attr.value === "string") {
          const matches = extractMagnetLinks(attr.value);
          if (matches.length > 0) {
            const magnetLink = enhanceMagnetLink(matches[0]);
            if (processedMagnetLinks.has(magnetLink)) continue;
            processedMagnetLinks.add(magnetLink);
            if (!node.querySelector(`.${BTN_CLASS}`)) {
              node.appendChild(createSendButton(magnetLink, "magnet"));
            }
          }
        }
      }
      for (const child of node.childNodes) {
        scanTextNodes(child);
      }
    }
  }

  function detectAll() {
    detectLinks();
    if (document.body) scanTextNodes(document.body);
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
    // 跳过自家管理站（@exclude 兜底）
    if (
      pageDomain === "offline.example.com" ||
      pageDomain.endsWith(".115.com") ||
      pageDomain === "115.com"
    ) {
      return;
    }

    scheduleScan();

    try {
      const observer = new MutationObserver((mutations) => {
        const shouldScan = mutations.some(
          (m) =>
            m.addedNodes.length > 0 ||
            (m.type === "attributes" &&
              (m.attributeName?.startsWith("data-") ||
                m.attributeName === "href"))
        );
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

    if (!isConfigured()) {
      console.info(
        "[Offlineweb] 尚未配置。油猴菜单 →「配置 Offlineweb（URL + Token）」"
      );
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", main);
  } else {
    main();
  }
})();
