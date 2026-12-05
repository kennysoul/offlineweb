# offlineweb Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 Cloudflare Workers 上实现可公开部署的 115 离线下载服务：管理员（密码 / Passkey / 可选 pauth）管 Cookie 与 API 用户；普通用户仅用 Bearer Token 提交任务。

**Architecture:** Hono Worker + D1；出站代持加密的 115 Cookie；`/api/v1` 只认 Token；管理端走本站 session。可选 Docker/Caddy 同构部署仅文档化。

**Tech Stack:** TypeScript、Hono、Cloudflare Workers、D1、Workers Secrets、Vitest（`@cloudflare/vitest-pool-workers`）、简易管理端（Vite + React 或同等轻量 SPA）、Web Crypto（PBKDF2 / AES-GCM / WebAuthn）

**Spec:** [docs/superpowers/specs/2026-12-05-offlineweb-design.md](../specs/2026-12-05-offlineweb-design.md)

## Global Constraints

- 提交内容禁止真实域名、邮箱、CF UUID、密钥、Cookie、Token；文档一律 `example.com` / `offline.example.com` / `auth.example.com`
- `wrangler.jsonc` 仅占位；真实配置进 gitignore 的 `wrangler.local.jsonc` / `.dev.vars`
- 115 UA 固定：`Mozilla/5.0 115Browser/35.6.0.3`
- 种子只在 Worker 内转 magnet，不向 115 上传 `.torrent`
- API 用户无任何网页能力；路径强制 `wp_path_id=<api_users.path_id>`
- 关闭密码登录前必须已有 Passkey 或已启用的 pauth 绑定

## Review Focus

- Setup 未完成时访问 `/api/v1/tasks` → 仍应按无 Cookie/未就绪返回 `503`，不得绕过 Setup 写 115
- 密码登录已禁用时 `POST /admin/api/login/password` → `403`，登录页不展示密码表单
- 仅剩密码时 `POST` 关闭密码登录 → `400`，开关保持启用
- API 用户 Token 调用 `/admin/api/*` → `401`（无 session）
- `POST /api/v1/tasks` 带自定义 `path_id`/`savepath` → 忽略，实际使用绑定 CID

## File Structure

```text
offlineweb/
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── wrangler.jsonc                 # 占位
├── wrangler.local.jsonc.example
├── .dev.vars.example
├── .gitignore
├── README.md                      # 中文
├── docs/caddy-api-bypass.example.caddy
├── migrations/0001_init.sql
├── src/
│   ├── index.ts                   # Hono 入口、挂载路由、Assets
│   ├── env.ts                     # Env 类型
│   ├── lib/
│   │   ├── crypto.ts              # PBKDF2、AES-GCM、token hash
│   │   ├── cookies-115.ts         # 解析粘贴文本
│   │   ├── torrent.ts             # bencode → magnet
│   │   ├── session.ts             # 管理员 session cookie
│   │   └── settings.ts            # settings 读写
│   ├── services/
│   │   ├── lixian.ts              # space / add_task / task_* 
│   │   ├── qr-login.ts            # 115 扫码换 Cookie
│   │   └── pauth.ts               # 可选 OIDC 辅助
│   ├── middleware/
│   │   ├── admin-session.ts
│   │   └── api-token.ts
│   └── routes/
│       ├── setup.ts
│       ├── admin-auth.ts          # 密码/Passkey/pauth/登出/安全设置
│       ├── admin-cookies.ts
│       ├── admin-users.ts         # API 用户 + Token
│       ├── admin-tasks.ts
│       └── api-v1.ts
├── app/                           # 管理端 SPA
│   ├── package.json（或 monorepo 根脚本 build）
│   ├── index.html
│   └── src/...
└── tests/
    ├── crypto.test.ts
    ├── cookies-115.test.ts
    ├── torrent.test.ts
    ├── auth-rules.test.ts
    ├── api-v1.test.ts
    └── helpers.ts
```

---

### Task 1: 仓库脚手架与占位配置

**Files:**
- Create: `package.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc`, `wrangler.local.jsonc.example`, `.dev.vars.example`, `.gitignore`, `src/index.ts`, `src/env.ts`, `README.md`（中文骨架）
- Test: `tests/smoke.test.ts`

**Interfaces:**
- Produces: `Env` 类型含 `DB`, `SESSION_SECRET`, `TOKEN_ENC_KEY`, `ORIGIN`；`app` 可 `export default` Worker

- [ ] **Step 1: 写失败冒烟测试** `tests/smoke.test.ts` — `GET /api/system/state` 期望 JSON 含 `state`

- [ ] **Step 2: 跑测试确认失败**

Run: `npm test -- tests/smoke.test.ts`  
Expected: FAIL（无应用或无路由）

- [ ] **Step 3: 实现脚手架** — Hono `GET /api/system/state` 先返回 `{ state: "NEEDS_SETUP" }`；`wrangler.jsonc` 占位 `offline.example.com` 与零 UUID；`.gitignore` 含 `.dev.vars`、`wrangler.local.jsonc`、`node_modules`、`dist`

- [ ] **Step 4: 跑测试确认通过**

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.json vitest.config.ts wrangler.jsonc wrangler.local.jsonc.example .dev.vars.example .gitignore src/index.ts src/env.ts README.md tests/smoke.test.ts
git commit -m "chore: scaffold Workers Hono project with placeholder config"
```

---

### Task 2: D1 schema 与加解密基础库

**Files:**
- Create: `migrations/0001_init.sql`, `src/lib/crypto.ts`, `src/lib/settings.ts`
- Test: `tests/crypto.test.ts`

**Interfaces:**
- Produces:
  - `hashPassword(password: string, salt?: Uint8Array): Promise<{ hashB64: string; saltB64: string }>`
  - `verifyPassword(password: string, hashB64: string, saltB64: string): Promise<boolean>`
  - `encryptAesGcm(keyRaw: string, plaintext: string): Promise<string>`
  - `decryptAesGcm(keyRaw: string, payload: string): Promise<string>`
  - `sha256Hex(input: string): Promise<string>`
  - `getSetting(db, key) / setSetting(db, key, value)`
- Tables: `admins`, `admin_passkeys`, `admin_sessions`, `settings`, `api_users`, `audit_logs`（字段对齐 spec §8）

- [ ] **Step 1: 写 `tests/crypto.test.ts`** — 密码往返校验成功/失败；AES 往返；同一明文两次密文不同

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现 `crypto.ts` + migration + `settings.ts`**

- [ ] **Step 4: 跑测试确认通过**；本地 `npx wrangler d1 migrations apply DB --local`

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: add D1 schema and crypto helpers"
```

---

### Task 3: Setup 与管理员密码登录 / 会话

**Files:**
- Create: `src/lib/session.ts`, `src/middleware/admin-session.ts`, `src/routes/setup.ts`, `src/routes/admin-auth.ts`（密码部分）
- Modify: `src/index.ts`
- Test: `tests/auth-rules.test.ts`（含 Review Focus：未 Setup、关密码、仅剩密码）

**Interfaces:**
- Produces:
  - `createAdminSession(env, adminId): Promise<string>`（Set-Cookie 值）
  - `requireAdmin` 中间件
  - `POST /api/setup` `{ username, password }` → 仅 `NEEDS_SETUP`
  - `POST /admin/api/login/password` `{ username, password }`
  - `POST /admin/api/logout`
  - `GET /api/system/state` → `NEEDS_SETUP` | `ACTIVE`，并含 `passwordLoginEnabled`、`passkeyConfigured`、`pauthConfigured`
  - `POST /admin/api/security/password-login` `{ enabled: boolean }` — 禁用时若无 Passkey 且无 pauth → `400`

- [ ] **Step 1: 写失败测试** — Setup 创建管理员后 `state=ACTIVE`；错误密码 `401`；`passwordLoginEnabled=false` 时密码登录 `403`；无备用方式时禁用密码 `400`

- [ ] **Step 2: 跑测试确认失败**

- [ ] **Step 3: 实现 Setup、session、密码登录与开关规则**（开关写入 `settings.password_login_enabled`，默认 `true`）

- [ ] **Step 4: 跑测试确认通过**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: admin setup, password login, and session"
```

---

### Task 4: 管理员 Passkey（WebAuthn）

**Files:**
- Create: 扩展 `src/routes/admin-auth.ts` 或 `src/routes/admin-passkey.ts`；可用 `@simplewebauthn/server`（若 Workers 兼容）或最小自研
- Modify: `src/lib/settings.ts`（challenge 可用 D1/`settings` 短 TTL 行）
- Test: `tests/auth-rules.test.ts` 增补 — 注册 Passkey 后允许关闭密码；删除最后 Passkey 且无 pauth 时若密码已关 → `400`

**Interfaces:**
- Produces:
  - `POST /admin/api/passkey/register/options` / `verify`（需 session）
  - `POST /admin/api/login/passkey/options` / `verify`
  - `DELETE /admin/api/passkey/:id`
- Consumes: Task 3 session；`ORIGIN` / hostname 作 RP ID

- [ ] **Step 1: 写失败测试**（可用 mock WebAuthn 响应或库的测试向量；至少锁定「有 Passkey 后可关密码」「不能删掉唯一备用方式」）

- [ ] **Step 2–4: 实现并跑通**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: admin Passkey register and login"
```

---

### Task 5: 可选 pauth OIDC 登录

**Files:**
- Create: `src/services/pauth.ts`, 路由挂在 `admin-auth`
- Test: `tests/auth-rules.test.ts` — 未配置 pauth 时开始 OIDC → `400`；配置后 callback 建 session；绑定 pauth 后可关密码

**Interfaces:**
- Produces:
  - `PUT /admin/api/security/pauth` `{ issuer, clientId, clientSecret, redirectUri }`（secret 加密存 D1 或仅存 Secrets 引用说明）
  - `GET /admin/api/login/pauth/start` → redirect
  - `GET /auth/callback` → 建本站 session
  - `DELETE /admin/api/security/pauth`（解绑；校验至少一种登录方式）
- 文档示例 issuer：`https://auth.example.com`

- [ ] **Step 1–4: 测试 → 实现 → 通过**（callback 可用 mock token endpoint）

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: optional pauth OIDC admin login"
```

---

### Task 6: 115 Cookie 解析、加密存储与 lixian 客户端

**Files:**
- Create: `src/lib/cookies-115.ts`, `src/services/lixian.ts`, `src/services/qr-login.ts`, `src/routes/admin-cookies.ts`
- Test: `tests/cookies-115.test.ts`；`tests/lixian.test.ts`（fetch mock）

**Interfaces:**
- Produces:
  - `parseCookieText(text: string): Record<string, string>`
  - `get115Auth(env): Promise<{ cookieHeader, uid, sign } | null>`
  - `addTaskUrl(env, { url, wp_path_id?, savepath? }): Promise<AddResult>`
  - `listTasks` / `deleteTask` / `retryTask` / `clearTasks`
  - Admin: `PUT /admin/api/cookies`（粘贴）、`POST /admin/api/cookies/qr/start|poll`、`POST /admin/api/cookies/verify`、`DELETE /admin/api/cookies`
- `AddResult` 含 `ok`、`errno?`、`verify_url?`、`message?`

- [ ] **Step 1: 测试** — 解析 `Cookie:` 头与 JSON；`add_task_url` mock 成功；911 返回 `verify_url`；无 Cookie 时 `addTaskUrl` 失败可映射 `503`

- [ ] **Step 2–4: 实现并跑通**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: 115 cookie management and lixian client"
```

---

### Task 7: 种子转磁力

**Files:**
- Create: `src/lib/torrent.ts`
- Test: `tests/torrent.test.ts`（夹具：最小合法 torrent 字节或 base64）

**Interfaces:**
- Produces: `torrentToMagnet(buf: ArrayBuffer): Promise<string>` → `magnet:?xt=urn:btih:...`

- [ ] **Step 1–4: 失败测试 → 实现 bencode info SHA-1 → 通过**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: convert torrent bytes to magnet"
```

---

### Task 8: API 用户、Token 回显与 `/api/v1`

**Files:**
- Create: `src/middleware/api-token.ts`, `src/routes/admin-users.ts`, `src/routes/api-v1.ts`
- Modify: `src/index.ts`
- Test: `tests/api-v1.test.ts`（含 Review Focus：忽略客户端 path、禁用用户、Token 访管理接口）

**Interfaces:**
- Produces:
  - Admin CRUD: `POST/GET/PATCH /admin/api/users`，`POST /admin/api/users/:id/token`（生成/轮换），`GET /admin/api/users/:id/token`（明文回显），禁用
  - `GET /api/v1/me`
  - `POST /api/v1/tasks` body `{ url }` → `addTaskUrl` + 强制 `wp_path_id`
  - `POST /api/v1/tasks/torrent` multipart `file`
- Token：`token_hash` + `token_enc`；生成用 `crypto.getRandomValues`

- [ ] **Step 1: 写失败测试** — 创建用户绑定 CID；Bearer 提交时 mock lixian 收到该 `wp_path_id`；body 里额外 `savepath` 不影响；disabled → `401`；无 Cookie → `503`；911 → `422`

- [ ] **Step 2–4: 实现并跑通**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: API users and public /api/v1 task endpoints"
```

---

### Task 9: 管理员任务与手动提交 API

**Files:**
- Create: `src/routes/admin-tasks.ts`
- Test: `tests/admin-tasks.test.ts`

**Interfaces:**
- Produces:
  - `GET /admin/api/tasks`
  - `POST /admin/api/tasks`（管理员可传 path/CID）
  - `POST /admin/api/tasks/torrent`
  - `POST /admin/api/tasks/:hash/retry`、`DELETE /admin/api/tasks/:hash`、`POST /admin/api/tasks/clear`

- [ ] **Step 1–4: 测试（需 admin session）→ 实现 → 通过**

- [ ] **Step 5: Commit**

```bash
git commit -m "feat: admin task list and submit APIs"
```

---

### Task 10: 管理端 SPA

**Files:**
- Create: `app/`（Vite + React）、构建输出到 Worker Assets `dist/`
- Modify: `wrangler.jsonc` `assets`；根 `package.json` scripts：`build` = 前端 + 类型检查
- Pages: Setup、Login、安全设置、Cookie、API 用户、提交、任务、帮助（curl 示例用 `example.com`）

**Interfaces:**
- Consumes: Task 3–9 的 JSON API；`credentials: 'include'`

- [ ] **Step 1: 搭建前端并实现各页最小可用 UI**（中文文案）

- [ ] **Step 2: 本地 `npm run build && npx wrangler dev` 手测 Setup→登录→贴 Cookie（可 mock）→建用户→复制 Token

- [ ] **Step 3: Commit**

```bash
git commit -m "feat: admin SPA for setup, auth, cookies, users, tasks"
```

---

### Task 11: 中文 README 与 Caddy `/api*` 示例

**Files:**
- Modify: `README.md`
- Create: `docs/caddy-api-bypass.example.caddy`

**Interfaces:**
- 文档覆盖：Workers 部署步骤、Secrets、Setup、可选 Passkey/pauth、API 示例、`handle /api*` 放行示例；无个人信息

- [ ] **Step 1: 写完文档**

- [ ] **Step 2: 自检 README 无真实域名/UUID**

- [ ] **Step 3: Commit**

```bash
git commit -m "docs: Chinese README and Caddy API bypass example"
```

---

### Task 12: 验收对照与整包测试

**Files:**
- Modify: 仅修缺口
- Test: 全量 `npm test`；对照 spec §13 验收标准逐条勾选

- [ ] **Step 1: 跑全量测试**

Run: `npm test`  
Expected: 全部 PASS

- [ ] **Step 2: 对照 spec 验收列表，缺则补测/补码**

- [ ] **Step 3: Commit（如有修复）**

```bash
git commit -m "test: cover remaining acceptance criteria"
```

---

## 执行说明

实现时按 Task 顺序推进；每 Task 独立可测、可提交。VPS/Docker 同构不单开 Task：以 README + Caddy 示例满足 spec 可选部署；若后续需要再加 `Dockerfile` 可作为跟进。
