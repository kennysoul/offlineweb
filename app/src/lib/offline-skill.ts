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
  ed2k, torrent, or cloud offline task.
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

## Endpoints

### GET ${base}/api/v1/me

Returns the bound account (\`name\`, \`path_id\`, \`enabled\`).

### POST ${base}/api/v1/tasks

JSON body. Path is enforced server-side from the token; do not send
\`path_id\` / \`wp_path_id\` / \`savepath\` to override.

\`\`\`json
{ "url": "magnet:?xt=urn:btih:..." }
\`\`\`

\`url\` may also be ed2k or http(s).

Success: \`{ "ok": true }\` (HTTP 200).

### POST ${base}/api/v1/tasks/torrent

\`multipart/form-data\` with field \`file\` = the \`.torrent\` bytes.
Server converts torrent → magnet; the \`.torrent\` is not uploaded to the
cloud drive.

Success: \`{ "ok": true }\` (HTTP 200).

${examplesHeading}

Check account:

\`\`\`bash
curl -sS ${base}/api/v1/me \\
  -H "Authorization: Bearer ${token}"
\`\`\`

Submit a link:

\`\`\`bash
curl -sS ${base}/api/v1/tasks \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"magnet:?xt=urn:btih:EXAMPLE"}'
\`\`\`

Submit a torrent file:

\`\`\`bash
curl -sS ${base}/api/v1/tasks/torrent \\
  -H "Authorization: Bearer ${token}" \\
  -F "file=@/path/to/file.torrent"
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
