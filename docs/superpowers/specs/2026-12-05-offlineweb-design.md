# offlineweb 设计说明

**日期：** 2026-12-05  
**状态：** 待审阅  
**仓库要求：** 可公开；提交内容不含真实域名、邮箱、账号 ID、Cookie、密钥

## 1. 目标

自托管的 **115 离线下载** 服务：管理员用网页管 Cookie / 用户 / 任务；普通用户只用 API Token（如 Tampermonkey）提交磁力 / 电驴 / 种子。

| 项 | 决定 |
|----|------|
| 主部署 | Cloudflare Workers |
| 可选部署 | 同构跑在 VPS（Docker + Caddy） |
| 脚本仓库 | 不在本项目（另开 Tampermonkey） |
| 文档域名 | 一律 `example.com`；真实值仅部署时填写 |

## 2. 范围

### 要做

- 管理员：115 Cookie（粘贴 / 扫码）、API 用户与 Token、离线任务、手动提交
- 普通用户：仅 Bearer API；强制落到管理员分配的目录 CID
- 全站共用一套 115 Cookie；用户之间只区分保存目录
- 管理员登录：初始化用户名+密码；可再绑定 Passkey、pauth；密码登录可开关

### 不做（v1）

- 每用户独立 115 账号
- 普通用户访问任何网页或管理接口
- 普通用户查/删/重试离线任务（避免看见全盘任务）
- 开放注册

## 3. 架构

### 3.1 主路径（Workers）

```text
管理员浏览器 ──密码 / Passkey / pauth──► offline.example.com（本站 session）
Tampermonkey ──Bearer Token──────────► offline.example.com /api/v1/*
Worker ──────Cookie + 115Browser UA──► 115.com 离线接口
（可选）pauth L2 ◄── OIDC ── offline.example.com
```

- **管理员身份**在本站维护（见 §4），不是「凡能进 pauth 的都是管理员」。
- **`/api/v1/*`** 只认 API Token，不走管理员登录（应用内跳过交互式鉴权）。
- 可选对接已有 **pauth**（`auth.example.com`）作第三种管理员登录方式。

### 3.2 可选 VPS（同构）

同一套应用。若前面还有网关做 forward_auth，需将 `/api*` 放行，由本应用校验 Token；管理员 UI 鉴权仍以本站为准（密码 / Passkey / pauth），避免与网关双重登录冲突。文档只给 Caddy 示例片段，不写真实主机名。

### 3.3 技术选型

| 层 | 选型 |
|----|------|
| 运行时 | Cloudflare Workers（按需 `nodejs_compat`） |
| HTTP | Hono |
| 存储 | D1 |
| 密钥 | Workers Secrets |
| 前端 | 管理端 SPA 或 Assets 静态页 |
| 可选 B | Node 适配 + Docker |

## 4. 管理员鉴权

### 4.1 初始化（强制密码）

首次部署进入 **Setup**：

1. 创建唯一（或首个）管理员：`username` + `password`
2. 密码用强哈希存储（如 PBKDF2 / scrypt，Workers Web Crypto 可行方案）
3. 完成后系统状态 `NEEDS_SETUP → ACTIVE`
4. Setup 完成前，除 setup 接口外均不可用

便于无 pauth、无 Passkey 设备时先把服务拉起来。

### 4.2 登录方式（可并存）

| 方式 | 说明 |
|------|------|
| **用户名 + 密码** | 默认启用；Setup 后立即可用 |
| **Passkey** | 本站 WebAuthn（RP = `offline.example.com`）；管理员登录后在「安全设置」里注册 |
| **pauth** | 可选 OIDC/L2：跳转 `auth.example.com`，回调后建立**本站 session**；pauth 短时 access token 不作长期凭证 |

登录页按当前开关展示可用方式。成功后一律签发 **本站 session cookie**。

### 4.3 密码登录开关

- 在至少绑定 **一种** 非密码方式（Passkey 或 pauth）之后，管理员可在设置中 **启用 / 禁用密码登录**。
- **禁止**在「仅剩密码」时关闭密码登录（否则锁死）。
- 禁用密码后：登录页不显示密码表单；已有密码哈希可保留，便于日后重新开启。
- 修改密码、解绑 Passkey、断开 pauth 时做同样的「至少保留一种可用登录方式」校验。

### 4.4 与旧结论的差异

不再采用「能登录 pauth 的用户自动全是管理员」。  
管理员账号在 offlineweb 内创建；pauth 只是可选登录通道（需在本站完成绑定 / 配置 client）。

## 5. API 用户（普通用户）

- 仅管理员在网页创建；**不能**登录任何页面
- 只认 `Authorization: Bearer <token>`
- 每用户恰好一个 `path_id`（115 目录 CID）；多用户可共享同一 CID
- 提交任务时忽略客户端传入的路径，始终用绑定的 `path_id`
- Token：管理员生成 / 轮换 / 禁用，且支持**再次明文查看**  
  - 存 `token_hash`（查找校验）+ `token_enc`（AES-GCM 回显）
- 禁用用户 → `401`

## 6. 115 Cookie

体验对齐 `115 plus`，改为服务端代持。

### 录入

1. **粘贴文本**：`k=v`、`Cookie:` 头、JSON 数组 / name-value；至少 `UID`/`CID`/`SEID`（可选 `KID`）
2. **扫码**：`qrcodeapi` 取码 → 轮询 → `passportapi` 换 Cookie（默认 appType 如 `alipaymini`）

### 存储与请求

- Cookie 整包 AES-GCM 加密入 D1
- 出站：`Cookie` + `User-Agent: Mozilla/5.0 115Browser/35.6.0.3`
- 校验 / 取签：`GET https://115.com/?ct=offline&ac=space`（`state === true`）

### 验证码

`errno` 911/990 等返回 `verify_url`；需管理员浏览器完成。API 调用方收到明确错误，提示找管理员过验证。

## 7. 离线下载

与扩展相同的核心链路（本仓库干净重写，不 vendoring 扩展代码）：

1. 从 `UID` 解析数字 `uid`（`_` 前段）
2. `ac=space` 取 `sign`
3. 种子：Worker 内 bencode → SHA-1 → magnet（**不**向 115 上传 `.torrent`）
4. `POST https://115.com/web/lixian/?ct=lixian&ac=add_task_url`（`url`/`uid`/`sign`/路径字段）

| 调用方 | 路径 |
|--------|------|
| API 用户 | 固定 `wp_path_id=<path_id>` |
| 管理员 UI | 可用默认云下载、`/` 路径模式或 CID |

批量提交建议间隔 ≥1.5s，降低验证码触发。  
管理员可另调：`task_lists` / `task_del` / `task_retry` / `task_clear`。

## 8. 数据模型（D1 示意）

```text
admins          管理员（用户名、密码哈希、密码登录是否允许等）
admin_passkeys  WebAuthn 凭证
admin_sessions  本站会话
settings        115 Cookie 密文、pauth client 配置、功能开关等
api_users       name, path_id, enabled, token_hash, token_enc
audit_logs      建议 v1：改 Cookie、建用户、转 Token、关键登录等
```

`settings` 示例开关：`password_login_enabled`、`pauth_enabled`、加密 Cookie blob。

## 9. 对外 API

基址：`https://offline.example.com/api/v1`  
鉴权：`Authorization: Bearer <token>`

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/v1/me` | `{ name, path_id, enabled }`（不含 token） |
| `POST` | `/api/v1/tasks` | `{ "url": "magnet:…\|ed2k://…" }` |
| `POST` | `/api/v1/tasks/torrent` | multipart `file`（`.torrent`） |

常见响应：`200` 成功；`401` Token 无效/禁用；`422` 需验证码（含 `verify_url`）；`503` Cookie 未配置或失效。

管理员用的 JSON（Cookie session）另路由实现：Cookie 管理、用户 CRUD、Token 回显、任务列表、手动提交等；不得对 API 用户开放。

## 10. 管理端页面

均需本站管理员 session：

1. Setup / 登录 / 登出（按开关显示密码、Passkey、pauth）
2. 安全设置：改密、注册/删除 Passkey、配置/绑定 pauth、开关密码登录
3. 115 Cookie：粘贴、扫码、校验、清除
4. API 用户：创建、`path_id`、启停、生成/轮换/禁用 Token、明文展示
5. 提交：链接或种子（管理员可覆盖路径）
6. 任务：列表、配额、重试、删除、清空
7. 帮助：API 说明与 `example.com` 示例 curl

## 11. 公开仓库与部署

**提交禁令：** 真实域名、邮箱、CF 账号/资源 UUID、密钥、Cookie、Token。

**做法：** `wrangler.jsonc` 占位；真实配置进 gitignore 的 `wrangler.local.jsonc` / `.dev.vars`；说明一律 `offline.example.com` / `auth.example.com`。

**Workers 部署顺序（摘要）：** 建 D1 → 配 Secrets → 部署并绑域名 → 打开站点完成 Setup（用户名密码）→ 配 115 Cookie →（可选）Passkey / pauth → 建 API 用户。

## 12. 安全要点

- 115 Cookie、可回显 Token 静态加密
- 生产仅 HTTPS；管理员写操作防 CSRF
- 关闭密码前校验仍有其它登录方式
- `/api/v1` 可写共享 115 账号，Token 按密码级保管
- 不自动化破解 115 验证码

## 13. 验收标准

- Setup 后可用用户名密码登录；绑定 Passkey 或 pauth 后可关闭密码登录，且无法在无备用方式时关闭
- 管理员可贴 Cookie / 扫码并校验
- 可建两名 API 用户共享同一 CID、另一用户不同 CID；Token 可回显
- Bearer 可提交 magnet 与种子；路径恒为用户 `path_id`
- API 用户无法访问管理 HTML/管理 JSON
- 公开克隆无个人信息；文档仅 `example.com`

## 14. 明确延期

- Tampermonkey 脚本仓库
- API 侧按用户过滤的任务历史
- 扫码 appType 的复杂偏好 UI（v1 给合理默认即可）
