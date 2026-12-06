# offlineweb

基于 Cloudflare Workers + Hono 的网盘离线下载管理服务。

提供轻量化的边缘计算架构，由服务端统一代持网盘凭证发起离线下载。普通用户或第三方自动化工具仅需持有专属 API Token，即可安全提交磁力链接或种子文件；任务写入管理员绑定的 CID，并可附加二级路径。

---

## 核心特性

- **边缘无服务器架构**：基于 Cloudflare Workers 计算与 Cloudflare D1 关系型数据库，低延迟、免维护 VPS。
- **高等级安全凭证代持**：网盘账号 Cookie、API Token 及外部身份密钥全部采用 AES-GCM 算法在数据库中加密静态持久化，出站调用统一伪装官方客户端特征。
- **双层权限与目录隔离模型**：
  - **管理端**：支持初始化向导、密码、Passkey（WebAuthn）与可选标准 OIDC 身份源。管理网盘 Cookie 状态、系统安全策略、API 用户及目录绑定。
  - **API 端**：普通用户或第三方工具（如 Tampermonkey 脚本、下载器自动化插件）仅通过 HTTP Bearer Token 提交任务；CID（`path_id`）由管理员绑定，可选相对子目录 `path` / `savepath`（如 `CID/My Folder`）。
- **多登录方式**：支持生物识别 Passkey 免密登录；支持任意兼容 OpenID Connect Discovery 的 IdP（须在本站完成身份绑定）；Setup / 改密要求 ≥8 位且含大小写、数字、特殊字符；可用 Wrangler 脚本重置管理员密码；在配置好至少一种备用登录方式后，支持彻底停用密码登录。生产环境建议在 Cloudflare 侧为登录相关路径配置 Rate Limiting（本应用未内置防爆破限流）。
- **公开仓库零泄露**：预置配置文件仅包含占位域名（`offline.example.com` / `auth.example.com`）与零 UUID，所有敏感配置与密钥均通过本地环境变量文件或 Workers Secrets 注入。

---

## 项目结构

```text
offlineweb/
├── app/                      # 管理端前端 SPA（React + Vite）
├── dist/                     # 前端打包输出产物（作为 Workers Static Assets 托管）
├── src/
│   ├── index.ts              # Hono Worker 主入口与路由装配
│   ├── env.ts                # Bindings 与环境变量类型定义
│   ├── lib/                  # 加密、密码哈希、会话管理、种子解析等工具库
│   ├── middleware/           # 管理员 Session 校验与 API Bearer Token 鉴权中间件
│   ├── routes/               # 系统状态、Setup、鉴权、Cookie、用户及任务 API
│   └── services/             # 网盘离线下载接口封装与二维码扫码状态机
├── migrations/               # D1 数据库 SQL 迁移文件
├── docs/                     # 架构设计与反向代理示例配置
├── tests/                    # Vitest 自动化单元与集成测试套件
├── wrangler.jsonc            # Cloudflare Worker 基础工程配置（占位值）
├── wrangler.local.jsonc.example # 个人真实配置模板（加入 .gitignore）
├── .dev.vars.example         # 本地开发 Secrets 示例
└── README.md
```

---

## 本地开发与测试

### 1. 依赖安装

```bash
npm install
```

### 2. 配置本地环境变量

复制环境配置文件并填入测试密钥（`.dev.vars` 已被 `.gitignore` 忽略）：

```bash
cp .dev.vars.example .dev.vars
cp wrangler.local.jsonc.example wrangler.local.jsonc
```

确保 `.dev.vars` 中包含加密密钥与 Origin：

```ini
# 当前为 D1 不透明会话，SESSION_SECRET 可选/预留（签名 cookie 时再启用）
SESSION_SECRET=example-session-secret-at-least-32-chars-long
TOKEN_ENC_KEY=example-token-encryption-key-32b
ORIGIN=https://offline.example.com
```

### 3. 执行测试

运行全量测试套件（含模拟 D1 数据库与网盘离线下载接口测试）：

```bash
npm test
```

### 4. 启动本地开发服务

```bash
# 构建前端并启动本地开发 Worker
npm run build
npm run dev
```

---

## Cloudflare Workers 生产部署

### 第一步：创建 Cloudflare D1 数据库

在 Cloudflare 控制台或使用 Wrangler CLI 创建 D1 数据库：

```bash
npx wrangler d1 create offlineweb-db
```

执行后会输出类似如下信息：
```text
[[d1_databases]]
binding = "DB"
database_name = "offlineweb-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

### 第二步：配置个人部署文件 `wrangler.local.jsonc`

复制模板文件 `wrangler.local.jsonc.example` 为 `wrangler.local.jsonc`，将你的真实 `database_id` 与绑定路由（例如 `offline.example.com`）填入其中：

```jsonc
{
  "$schema": "node_modules/wrangler/config-schema.json",
  "name": "offlineweb",
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "offlineweb-db",
      "database_id": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
    }
  ],
  "routes": [
    {
      "pattern": "offline.example.com",
      "custom_domain": true
    }
  ]
}
```

> **提示**：`wrangler.local.jsonc` 已在 `.gitignore` 中被忽略，请勿将包含真实域名与 UUID 的文件提交至公开代码仓库。

### 第三步：配置生产 Secrets

通过 Wrangler 向 Cloudflare 安全存储注入敏感密钥：

```bash
# 凭据 AES-GCM 静态加密主密钥（建议为 32 字节高强度随机字符串）
npx wrangler secret put TOKEN_ENC_KEY

# 可选/预留：当前会话为 D1 不透明 ID，不依赖 SESSION_SECRET；若日后改为签名 cookie 再配置
# npx wrangler secret put SESSION_SECRET
```

### 第四步：执行 D1 数据库迁移

初始化数据库表结构（创建管理员表、会话表、设置表、API 用户表等）：

```bash
npx wrangler d1 migrations apply DB --remote --config wrangler.local.jsonc
```

### 第五步：构建前端并发布部署

```bash
# 1. 构建前端 SPA 到 dist/ 目录
npm run build

# 2. 部署 Worker 及静态资源
npx wrangler deploy --config wrangler.local.jsonc
```

---

## 系统初始化向导（Setup）

部署完成后，在浏览器访问你的域名：`https://offline.example.com`。

1. **初始状态检测**：初次部署数据库为空，系统状态处于 `NEEDS_SETUP`，访问页面会自动进入 `/setup` 引导流程。
2. **创建管理员账号**：输入初始管理员用户名与安全密码（≥8 位，须同时包含大小写字母、数字与特殊字符）。系统使用强单向哈希（PBKDF2-SHA256 加盐）保存密码。
3. **完成初始化**：创建成功后，系统状态转换为 `ACTIVE`，随后自动跳转至登录页。

### 用 Wrangler 重置管理员密码

忘记密码或无法登录时，可在本机用 D1 远程重置（需已配置 `wrangler.local.jsonc` 与 Cloudflare 登录）：

```bash
npm run reset-admin-password -- --password 'Your-NewPass1!'
# 可选：--username admin  --config wrangler.local.jsonc  --local（本地 D1）
```

脚本会写入新的密码哈希，并清除该管理员现有会话。

---

## 网盘账号凭证配置

登录管理员后台后，前往 **「Cookie」** 页面：

- **方式一：手动录入 Cookie**  
  在文本框中粘贴已登录网盘网页版的有效 Cookie（包含 `UID`、`CID`、`SEID` 等关键字段），点击「保存」。
- **方式二：客户端扫码登录**  
  点击「扫码」，使用手机端网盘 App 扫描屏幕上的二维码并确认授权。Worker 会自动轮询并安全捕获 Cookie。
- **凭证存储与安全**：保存的 Cookie 均经由 `TOKEN_ENC_KEY` AES-GCM 加密后存入 D1，后台支持随时重新校验或一键删除。

---

## 管理员多认证体系与安全加固（可选）

在管理端后台的 **「设置」** 页面中，可进一步提升管理入口的安全级别：

### 1. 配置 Passkey（WebAuthn）

- 点击「注册新的 Passkey」，输入设备或密钥备注名称。
- 浏览器将调起系统生物识别或硬件安全密钥（如 Touch ID、Face ID、Windows Hello、YubiKey）。
- 注册成功后，管理员在登录页可直接点击「Passkey 快速登录」进行免密身份验证。

### 2. 对接标准 OIDC 身份源

offlineweb 支持任意兼容 [OpenID Connect Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html) 的 IdP（保存 Issuer 时会拉取 `/.well-known/openid-configuration` 解析授权/换票端点）：

- 在设置中填写：
  - **Issuer**：例如 `https://auth.example.com`（须提供标准 Discovery 文档）
  - **Client ID** / **Client Secret**：在 IdP 处申请（Secret 静态加密存储）
  - **Redirect URI**：固定填写为 `https://offline.example.com/auth/callback`
- 保存客户端配置后，须在已登录的管理会话中点击「绑定身份」：完成 OIDC 回调后本站会存储该 IdP `sub` 并启用登录。仅匹配已绑定 `sub` 的回调才会建立本站管理员 Session（不会把任意成功换票映射为管理员）。
- 绑定成功后，登录页才会出现「使用 OIDC 登录」选项。

### 3. 停用密码登录

- 当系统已绑定 **至少一种** 非密码登录方式（Passkey 或 OIDC）时，管理员可以在设置中将「密码登录」开关切换为关闭状态。
- 关闭后，登录界面将隐藏密码输入框并拒绝一切密码登录请求。
- **防锁死保护**：若未绑定任何 Passkey 或 OIDC，系统强制禁止关闭密码登录。
- Setup / 改密要求密码 ≥8 位，且须含大小写字母、数字与特殊字符。也可用 `npm run reset-admin-password` 经 Wrangler 重置。应用本身不做登录防爆破限流；若公网暴露，请在 Cloudflare 为 `/admin/api/login/*` 等路径配置 Rate Limiting。

---

## API 用户与 `/api/v1` 接口调用指南

### 管理端创建 API 用户

1. 进入管理端后台的 **「用户」** 页面。
2. 点击「+」添加用户，输入用户名称，并可填入该用户专属的网盘目录 ID（`path_id`，即对应文件夹的 CID）；留空则使用网盘官方默认「云下载」目录。
3. 创建时会自动生成 API Token（可在编辑页查看、复制或重新生成；亦可设置初始密码与是否允许 Web 登录）。

### `/api/v1` 接口调用示例

所有对外下载接口均以 `https://offline.example.com/api/v1` 为基础路径，请求头必须携带 `Authorization: Bearer <YOUR_API_TOKEN>`。

#### 1. 查询当前用户信息及绑定目录

```bash
curl -X GET "https://offline.example.com/api/v1/me" \
  -H "Authorization: Bearer YOUR_API_TOKEN"
```

**响应示例：**
```json
{
  "name": "user1",
  "path_id": "123456789012345678",
  "enabled": true
}
```

#### 2. 提交离线下载链接（磁力链接 / ed2k / HTTP(S) 下载地址）

```bash
curl -X POST "https://offline.example.com/api/v1/tasks" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567",
    "path": "My Folder"
  }'
```

CID 由管理员绑定，不可改；可选字段 `path`（或同义 `savepath`）可添加二级路径（上例即 `CID/My Folder`）。省略则写入 CID 根目录（未绑定 CID 时用 115 默认「云下载」）。

**响应示例：**
```json
{
  "ok": true
}
```

#### 3. 提交 `.torrent` 种子文件

```bash
curl -X POST "https://offline.example.com/api/v1/tasks/torrent" \
  -H "Authorization: Bearer YOUR_API_TOKEN" \
  -F "file=@/path/to/download.torrent" \
  -F "path=My Folder"
```

**响应示例：**
```json
{
  "ok": true
}
```

#### 状态码与异常响应说明

| HTTP 状态码 | 错误码 / 说明 | 应对方式 |
| :--- | :--- | :--- |
| `200 OK` | `{"ok": true}` | 任务已成功提交至网盘离线下载队列 |
| `401 Unauthorized` | `{"error": "unauthorized"}` | Token 错误、缺失，或该 API 用户在后台已被禁用 |
| `422 Unprocessable Entity` | `{"error": "captcha_required", "verify_url": "..."}` | 触发了网盘账号安全验证码，可访问 `verify_url` 在浏览器完成人机验证 |
| `503 Service Unavailable` | `{"error": "cookie_not_configured"}` 或 `{"error": "cookie_invalid"}` | 网盘凭证未配置或已过期失效，需通知管理员在后台更新 Cookie |

---

## 反向代理与 Caddy 网关配置

如果将 offlineweb 部署在自建 VPS 或自建反向代理网关（例如使用 Authelia / Authentik 等配置了 `forward_auth` 的前置 Caddy 服务器）之后：

- **关键规则**：必须将所有以 `/api*` 开头的路由规则设置为 **直接放行（Bypass）**。因为 Tampermonkey 脚本或自动化下载插件使用 Bearer Token 直连，若网关拦截并返回重定向 HTML 登录页，会导致 API 调用中断。
- **管理界面**：网页端流量由 offlineweb 内置的独立 Setup / 密码 / Passkey / OIDC 体系鉴权，无需在前置网关层做双重认证重定向。

参考配置文件模板：[`docs/caddy-api-bypass.example.caddy`](docs/caddy-api-bypass.example.caddy)

---

## 安全与隐私声明

为了保护个人数据与凭据安全，本仓库严格遵循公开开源安全规范：
- 代码库及示例配置中绝不包含任何真实个人域名、邮箱、Cloudflare 资源 UUID、网盘真实账号 Cookie 或生产 Token。
- 所有示例统一使用 RFC 2606 保留域名（`example.com`、`offline.example.com`、`auth.example.com`）。
- 部署时所有私有配置与密钥请务必妥善保存在 `.dev.vars`、`wrangler.local.jsonc` 或 Cloudflare Secrets 中，切勿提交至公开代码托管平台。
