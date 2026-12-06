import { api, HttpError } from "../api";

const PLACEHOLDER_ORIGIN = "https://YOUR_SITE_ORIGIN";
const PLACEHOLDER_TOKEN = "YOUR_API_TOKEN";

function skillBody(base: string, token: string, filled: boolean): string {
  const title = filled
    ? "Offline task API (pre-filled)"
    : "Offline task API (fill in credentials)";

  const intro = filled
    ? `This file was downloaded from the user's **设置** page and already contains
**this user's** site URL and API token. Do not commit it to a public repo or
share it; the token is a secret.`
    : `This is a **redacted** template from the Help page. Replace the placeholders
before use:

- \`${PLACEHOLDER_ORIGIN}\` → your site origin (e.g. \`https://example.com\`)
- \`${PLACEHOLDER_TOKEN}\` → your API Token from 设置

Do not commit a filled copy to a public repo.`;

  const credNote = filled
    ? "Do **not** invent a different base URL or token. Do **not** ask the user to paste the token again unless a request returns 401."
    : "Ask the user for origin + token if placeholders are still present, or have them download the full skill from 设置.";

  const examplesHeading = filled
    ? "## curl examples (already filled)"
    : "## curl examples (replace placeholders)";

  return `---
name: offline-task
description: >-
  Submit magnet, ed2k, HTTP(S), or torrent offline-download tasks via this
  user's offline-task API. Use when the user asks to 离线下载, add a magnet,
  ed2k, torrent, or cloud offline task. Do not read or decode link contents;
  POST the URL as-is and only check ok:true.
---

# ${title}

${intro}

## Credentials

- Base URL: \`${base}\`
- Authorization header: \`Bearer ${token}\`

Always send:

\`\`\`http
Authorization: Bearer ${token}
\`\`\`

## When to use

- User wants to add an offline download (magnet / ed2k / http(s) URL).
- User provides a \`.torrent\` file path to submit.
- User asks to check who the token belongs to (\`/api/v1/me\`).

${credNote}

## Agent rules (save tokens)

**Do not** open, fetch, decode, summarize, or otherwise inspect magnet / ed2k /
HTTP(S) link contents. That wastes tokens and time; the offline service only
needs the raw URL string.

**Do:**

1. Take the link text the user already gave (or a path to a \`.torrent\`).
2. \`POST\` it exactly as specified below (\`url\` JSON or torrent multipart).
3. Stop after checking submit success: HTTP 200 and \`{ "ok": true }\`.

**Do not** list/poll tasks, verify file names inside the magnet, or “preview”
the resource unless the user explicitly asks.

## Endpoints

### GET ${base}/api/v1/me

Returns the bound account (\`name\`, \`path_id\`, \`enabled\`).

### POST ${base}/api/v1/tasks

JSON body. CID (\`path_id\`) is fixed by the admin token binding — never send
\`path_id\` / \`wp_path_id\` to override. Optional relative folder under that
CID: \`path\` or \`savepath\` (same meaning). Example: \`"path":"My Folder"\`
→ save under \`CID/My Folder\`. Absolute paths (\`/...\`) and \`..\` are rejected.

\`\`\`json
{ "url": "magnet:?xt=urn:btih:...", "path": "My Folder" }
\`\`\`

\`url\` may also be ed2k or http(s). Omit \`path\`/\`savepath\` to use the CID root
(or 115 default「云下载」if the account has no bound CID).

Success criterion: HTTP 200 and body \`{ "ok": true }\`. That is enough;
do not follow up with extra GETs unless asked.

### POST ${base}/api/v1/tasks/torrent

\`multipart/form-data\` with field \`file\` = the \`.torrent\` bytes.
Optional form field \`path\` or \`savepath\` = relative folder under the bound CID.
Server converts torrent → magnet; the \`.torrent\` is not uploaded to the
cloud drive. Prefer posting the file path directly — do not parse the
torrent yourself.

Success criterion: HTTP 200 and body \`{ "ok": true }\`.

${examplesHeading}

Check account:

\`\`\`bash
curl -sS ${base}/api/v1/me \\
  -H "Authorization: Bearer ${token}"
\`\`\`

Submit a link (optional folder under bound CID):

\`\`\`bash
curl -sS ${base}/api/v1/tasks \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"magnet:?xt=urn:btih:EXAMPLE","path":"My Folder"}'
\`\`\`

Submit a torrent file:

\`\`\`bash
curl -sS ${base}/api/v1/tasks/torrent \\
  -H "Authorization: Bearer ${token}" \\
  -F "file=@/path/to/file.torrent" \\
  -F "path=My Folder"
\`\`\`

## Errors (short)

| HTTP | Meaning |
|------|---------|
| 401 | Bad/missing token |
| 400 | Bad request / add failed (see \`error\`) |
| 422 | Captcha required (\`captcha_required\`, may include \`verify_url\`) |
| 502 | Upstream briefly unreachable — retry once |
| 503 | Cookie missing/invalid on server — tell the admin |

After \`ok: true\`, the task is queued; progress is visible in the web「任务」page.
`;
}

/** Full skill with real origin + token (download from 用户设置 only). */
export function buildFilledOfflineSkillMd(opts: {
  origin: string;
  token: string;
}): string {
  const base = opts.origin.replace(/\/+$/, "");
  return skillBody(base, opts.token.trim(), true);
}

/** Redacted template (Help page) — user fills origin/token themselves. */
export function buildTemplateOfflineSkillMd(): string {
  return skillBody(PLACEHOLDER_ORIGIN, PLACEHOLDER_TOKEN, false);
}

export async function fetchUserApiToken(): Promise<string> {
  try {
    const data = await api<{ token: string }>("/user/api/token");
    if (!data.token) throw new Error("token_empty");
    return data.token;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) {
      throw new Error("尚未生成 API Token，请先在本页生成后再下载");
    }
    throw e;
  }
}

export function downloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
