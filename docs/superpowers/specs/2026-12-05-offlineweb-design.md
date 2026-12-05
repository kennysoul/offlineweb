# offlineweb Design Spec

**Date:** 2026-12-05  
**Status:** Draft for review  
**Repo:** public-ready (no personal domains, emails, or account IDs in committed files)

## 1. Purpose

`offlineweb` is a self-hosted web service that submits magnet / ed2k / torrent links to **115 offline download**, with:

- An **admin web UI** protected by **pauth** (Passkey / OAuth IdP already deployed on Cloudflare Workers)
- A **machine API** for Tampermonkey (and other clients), authenticated by **API tokens**
- Support for **multiple API users**, each bound to one 115 directory CID

Primary deploy target: **Cloudflare Workers**. Optional: same app on a VPS behind Caddy (isomorphic).

Tampermonkey scripts are **out of scope** for this repo (developed separately against the API).

## 2. Goals and non-goals

### Goals

- Admin can manage 115 cookies (paste text or QR login), same capability as the `115 plus` browser extension
- Admin can create API users, assign path CIDs, generate / rotate / disable tokens, and **re-display token plaintext**
- API users submit downloads without browser login; save path is forced from their assigned CID
- One shared 115 account (cookies) for the whole deployment; users only differ by destination CID
- Repository and docs use `example.com` placeholders; real values only at deploy time

### Non-goals (v1)

- Per-user 115 accounts
- API users browsing or managing the web UI
- API users listing / deleting / retrying offline tasks (admin-only; avoids cross-user task visibility)
- Shipping Tampermonkey scripts in this repo
- Open self-registration

## 3. Architecture

### 3.1 Preferred: Workers-native (mode A)

```text
Browser  --pauth L2 OIDC-->  auth.example.com
Browser  --session cookie--> offline.example.com (admin UI + admin APIs)
Tampermonkey --Bearer token--> offline.example.com /api/v1/*
Worker  --Cookie + 115Browser UA--> 115.com lixian APIs
```

- **Admin identity:** any user who completes pauth L2 login against this app’s OAuth client is an **admin**. No separate admin allowlist in offlineweb.
- **API users:** local rows in D1 only. They never use pauth and have **no web UI**.
- **`/api/v1/*` skips pauth:** middleware accepts only Bearer API tokens (application-level bypass of interactive auth).

### 3.2 Optional: VPS + Caddy (mode B)

Same application binary/logic. Caddy:

1. `handle /api*` → reverse_proxy without `forward_auth` (token auth inside the app)
2. All other routes → `forward_auth` to `https://auth.example.com/api/verify` (pauth L1)

Mode B is optional packaging; mode A is the default documented deploy path.

### 3.3 Stack

| Layer | Choice |
|-------|--------|
| Runtime | Cloudflare Workers (`nodejs_compat` as needed) |
| HTTP | Hono |
| DB | D1 |
| Secrets | Workers Secrets (`SESSION_SECRET`, `TOKEN_ENC_KEY`, OAuth client secret, etc.) |
| Frontend | Small admin SPA or server-rendered pages under Workers Assets |
| Optional B | Node adapter + Docker + Caddy snippet in docs |

## 4. Auth model

### 4.1 Admin (web)

1. Unauthenticated visit to UI → redirect to pauth L2 authorize (`auth.example.com`)
2. Code exchange → create **local admin session** cookie on `offline.example.com`
3. pauth access tokens are short-lived; do **not** use them as long-lived app credentials
4. Logout clears local session

Any successful L2 login for this client = admin. Restrict who can use the app by controlling who exists / is active in pauth and who is allowed on the OAuth client—not via a second allowlist in offlineweb.

### 4.2 API users (token only)

- Created only by an admin in the UI
- Authenticate solely with `Authorization: Bearer <token>`
- No HTML routes; requests to `/` or admin paths with only a token still get no UI session
- Disabled users → `401`

### 4.3 Token storage and display

- Admin can generate, rotate, disable tokens
- Admin can **view plaintext again** after generation → store ciphertext in D1 (AES-GCM with `TOKEN_ENC_KEY`), not hash-only
- Verify requests by decrypting or by storing a lookup hash **in addition** to ciphertext; preferred: store `token_hash` (SHA-256) for lookup + `token_enc` for reveal

## 5. 115 cookie management

Aligned with `115 plus` UX; storage differs (server-side).

### 5.1 Ingest

1. **Paste cookie text** — accept `k=v; …`, `Cookie:` header lines, JSON array / name-value objects; extract at least `UID`, `CID`, `SEID` (optional `KID`)
2. **QR login** — same flow as the extension:
   - `GET https://qrcodeapi.115.com/api/1.0/{appType}/1.0/token/`
   - QR image + poll `get/status`
   - `POST https://passportapi.115.com/app/1.0/{appType}/1.0/login/qrcode/` → cookies

### 5.2 Persistence and use

- Encrypt cookie blob at rest (AES-GCM, Workers secret)
- Outbound calls set:
  - `Cookie: UID=…; CID=…; SEID=…; KID=…`
  - `User-Agent: Mozilla/5.0 115Browser/35.6.0.3`
- Validate with `GET https://115.com/?ct=offline&ac=space` (`state === true`); also obtain `sign`

### 5.3 Captcha

On errno `911` / `990` (or verification messages), return `verify_url` to the admin UI / API caller. Completing captcha requires a browser; API users get a clear error asking an admin to verify.

## 6. Offline download behavior

Port the extension’s core sequence:

1. Resolve numeric `uid` from `UID` cookie (substring before `_`)
2. `GET /?ct=offline&ac=space` → `sign`
3. Torrents: server-side bencode → SHA-1 infohash → magnet (no torrent upload to 115)
4. `POST https://115.com/web/lixian/?ct=lixian&ac=add_task_url`  
   Body: `url`, `uid`, `sign`, and path fields

### Path rules

| Caller | Path behavior |
|--------|----------------|
| API user | Always `wp_path_id=<user.path_id>`; ignore client-supplied path |
| Admin (UI) | May use default `/云下载`, path mode (`/` + `savepath`), or explicit CID |

Constraints:

- Each API user has **exactly one** `path_id` (115 directory CID)
- The same `path_id` **may** be assigned to multiple users
- Only admins set or change `path_id`

Throttle bulk submits (~1.5s+) where the UI/API batches links, to reduce captcha triggers.

Admin-only task ops (list / delete / retry / clear) use the same lixian endpoints as `115 plus`.

## 7. Multi-user data model

### 7.1 Relationships

```text
[Admin via pauth] 1..* sessions
[Deployment] 1 shared 115 cookie set
[api_users] N — path_id → 115 CID (many users may share one CID; one user has one CID)
```

### 7.2 Tables (D1)

**`settings`**

- Key/value or single-row config: encrypted 115 cookies, OAuth client id (secret in Workers Secrets), app origin metadata

**`api_users`**

| Column | Notes |
|--------|--------|
| `id` | Primary key |
| `name` | Display name |
| `path_id` | 115 CID (required) |
| `enabled` | Boolean |
| `token_hash` | SHA-256 for Bearer lookup |
| `token_enc` | AES-GCM ciphertext for admin reveal |
| `created_at` / `updated_at` | Timestamps |

**`admin_sessions`**

- Session id, pauth subject / name snapshot, expiry

**`audit_logs`** (v1 recommended)

- Admin actions: cookie update, user create, token rotate, task submit (optional for API submits)

## 8. HTTP API

Base: `/api/v1`  
Auth: `Authorization: Bearer <token>`  
Docs in repo use `https://offline.example.com`.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/v1/me` | `{ name, path_id, enabled }` (never returns token) |
| `POST` | `/api/v1/tasks` | JSON `{ "url": "magnet:…\|ed2k://…" }` → add offline task |
| `POST` | `/api/v1/tasks/torrent` | multipart field `file` (`.torrent`) → convert → add |

### Responses

- `200` — `{ "ok": true, ... }`
- `401` — missing / invalid / disabled token
- `422` — captcha required `{ "ok": false, "errno": 911, "verify_url": "…" }`
- `503` — 115 cookies missing or invalid

Admin browser JSON routes (session cookie, not under the public token contract) support cookie management, user CRUD, token reveal, task list, and admin submit. Exact paths are implementation details but must not grant API users any HTML or admin JSON access.

## 9. Admin web UI

Pages (all behind pauth L2 session):

1. Login / logout (via pauth)
2. 115 cookies: paste, QR, verify, clear
3. API users: create, set `path_id`, enable/disable, generate/rotate/disable token, **show plaintext**
4. Submit: paste links or upload torrent (admin path override allowed)
5. Tasks: list, quota, retry, delete, clear finished/failed
6. Help: origin, curl examples with `example.com`

API users hitting any UI route remain unauthenticated for session purposes (no login form for them).

## 10. Privacy and public GitHub

Committed tree must not contain:

- Real domains (`example.com`, `example.com`, etc.), emails, Cloudflare account IDs, D1/KV UUIDs, client secrets, cookies, or tokens

Use:

- `wrangler.jsonc` placeholder template (`offline.example.com`, nil UUIDs)
- gitignored `wrangler.local.jsonc` / `.dev.vars` for real deploy
- README / docs: `auth.example.com`, `offline.example.com`, `https://offline.example.com/api/v1/...`

## 11. Deployment notes

### Mode A (Workers)

1. Create D1 + set secrets
2. Register pauth L2 OAuth client: redirect `https://offline.example.com/auth/callback`
3. Bind custom domain; deploy Worker + assets
4. Admin opens site → pauth login → configure 115 cookies → create API users

### Mode B (VPS, optional)

- Run the same app via Node/workerd
- Caddy: bypass `forward_auth` for `/api*`; protect UI with pauth L1 `/api/verify`
- Document snippet only; no personal hostnames

## 12. Security notes

- Encrypt 115 cookies and revealable API tokens at rest
- HTTPS only in production
- CSRF protection on cookie-authenticated admin mutating routes
- Rate-limit token auth endpoints lightly if cheap to do on Workers
- Captcha and 115 risk remain; do not automate captcha bypass
- Public `/api/v1` is powerful (writes to the shared 115 account)—treat tokens like passwords

## 13. Implementation reference (115)

Derived from `/Users/kenny/codes/extension/115 plus` (not vendored; reimplement cleanly):

- Add: `POST https://115.com/web/lixian/?ct=lixian&ac=add_task_url`
- Sign/space: `GET https://115.com/?ct=offline&ac=space`
- Tasks: `task_lists` / `task_del` / `task_retry` / `task_clear`
- UA: `Mozilla/5.0 115Browser/35.6.0.3`
- Torrents → magnet client-side (here: Worker-side), never multipart upload to 115

## 14. Success criteria

- Admin can log in via pauth, set cookies by paste and by QR, and see verification status
- Admin can create two API users sharing one CID and one user with another CID; tokens revealable in UI
- Bearer API can add magnet and torrent; path always equals that user’s `path_id`
- API user cannot access admin HTML or admin JSON
- Fresh clone of the public repo has no personal identifiers; deploy docs work with `example.com` placeholders
- Optional: documented Caddy bypass for `/api*` for mode B

## 15. Open follow-ups (explicitly deferred)

- Tampermonkey script repository
- Per-user task history filtered in API
- QR appType preference UI beyond a sensible default (e.g. `alipaymini`)
