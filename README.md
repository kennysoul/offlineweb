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

本地开发使用仓库里的 `wrangler.jsonc`（占位 D1）+ `.dev.vars`。复制并填入测试密钥（`.dev.vars` 已被 `.gitignore` 忽略）：

```bash
cp .dev.vars.example .dev.vars
```

```ini
# 当前为 D1 不透明会话，SESSION_SECRET 可选/预留（签名 cookie 时再启用）
SESSION_SECRET=example-session-secret-at-least-32-chars-long
TOKEN_ENC_KEY=example-token-encryption-key-32b
ORIGIN=https://offline.example.com
```

> `wrangler.local.jsonc` 仅用于**生产部署**（见下文），`npm run dev` 不会读取它。

### 3. 执行测试

运行全量测试套件（含模拟 D1 数据库与网盘离线下载接口测试）：

```bash
npm test
```

### 4. 启动本地开发服务

```bash
# 构建前端并启动本地开发 Worker（默认读 wrangler.jsonc）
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

执行后会得到 `database_id`（UUID）。把它填进下一步的 `wrangler.local.jsonc` 即可（CLI 打印格式随 Wrangler 版本可能是 TOML 或 JSON，以输出中的 id 为准）。

### 第二步：配置个人部署文件 `wrangler.local.jsonc`

复制完整模板（含 `main` / `assets` / `vars`，否则无法部署）：

```bash
cp wrangler.local.jsonc.example wrangler.local.jsonc
```

编辑 `wrangler.local.jsonc`，至少填入：

- `d1_databases[0].database_id`：上一步创建 D1 得到的 UUID  
- `vars.ORIGIN` 与 `routes[0].pattern`：你的访问域名（例如 `https://offline.example.com` / `offline.example.com`）

> **提示**：`wrangler.local.jsonc` 已在 `.gitignore` 中；含真实域名与 UUID，不要提交。

### 第三步：配置生产 Secrets

通过 Wrangler 向该 Worker 注入敏感密钥（建议带上本地配置，确保落到正确 Worker）：

```bash
# 凭据 AES-GCM 静态加密主密钥（建议为 32 字节高强度随机字符串）
npx wrangler secret put TOKEN_ENC_KEY --config wrangler.local.jsonc

# 可选/预留：当前会话为 D1 不透明 ID，不依赖 SESSION_SECRET；若日后改为签名 cookie 再配置
# npx wrangler secret put SESSION_SECRET --config wrangler.local.jsonc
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

1. **初始状态检测**：数据库尚无管理员时，系统状态为 `NEEDS_SETUP`，打开站点会**直接显示 Setup 引导页**（无需手动打开某个路径）。
2. **创建管理员账号**：输入初始管理员用户名与安全密码（≥8 位，须同时包含大小写字母、数字与特殊字符）。系统使用强单向哈希（PBKDF2-SHA256 加盐）保存密码。
3. **完成初始化**：创建成功后，系统状态转换为 `ACTIVE`，随后进入登录页。

### 用 Wrangler 重置管理员密码

忘记密码或无法登录时，可在本机用 D1 远程重置（需已配置 `wrangler.local.jsonc` 与 Cloudflare 登录；默认 `--remote`）：

```bash
npm run reset-admin-password -- --password 'Your-NewPass1!'
# 可选：--username admin  --config wrangler.local.jsonc  --local（本地 D1）
```

脚本会写入新的密码哈希，并清除该管理员现有会话。

---

## 网盘账号凭证配置

登录管理员后台后，前往主导航 **「凭证」** 页面：

- **方式一：手动录入 Cookie**  
  在文本框中粘贴已登录网盘网页版的有效 Cookie（至少含 `UID`、`CID`、`SEID` 等关键字段），点击「保存」。
- **方式二：客户端扫码登录**  
  点击「扫码」，使用手机端网盘 App 扫描屏幕上的二维码并确认授权。Worker 会自动轮询并安全捕获 Cookie。
- **凭证存储与安全**：保存的 Cookie 均经由 `TOKEN_ENC_KEY` AES-GCM 加密后存入 D1，后台支持随时重新校验或一键删除。

---

## 管理员多认证体系与安全加固（可选）

管理端主导航 **「设置」** 实际包含两块：上方是**用户 / 账号列表**，下方是**全局 OIDC 客户端配置**。

### 1. 配置 Passkey（WebAuthn）

- 打开 **「设置」** → 在用户列表中找到管理员账号，点 **Passkey** 图标。
- 输入备注名称并注册；浏览器会调起生物识别或硬件密钥（Touch ID、Face ID、Windows Hello、YubiKey 等）。
- 注册成功后，登录页可使用 Passkey 登录。

### 2. 对接标准 OIDC 身份源

offlineweb 支持任意兼容 [OpenID Connect Discovery](https://openid.net/specs/openid-connect-discovery-1_0.html) 的 IdP（保存 Issuer 时会拉取 `/.well-known/openid-configuration`）：

1. 在 **「设置」** 下方的 **OIDC 设置** 中填写并保存：
   - **Issuer**：例如 `https://auth.example.com`
   - **Client ID** / **Client Secret**（Secret 静态加密存储）
   - **Redirect URI**：一般为 `https://offline.example.com/auth/callback`
2. 仍在用户列表中，点管理员账号的 **OIDC** 图标 → **绑定**（完成 IdP 回调后本站保存该 `sub`）。仅已绑定的 `sub` 可登录，不会把任意成功换票的账号映射成管理员。
3. 绑定成功后，登录页才会出现 OIDC 登录入口。

### 3. 停用密码登录

- 在用户列表里点账号的 Web / 密码相关控件；须已绑定 **至少一种** 非密码方式（Passkey 或 OIDC）后才能关闭密码登录。
- 关闭后，登录页隐藏密码框并拒绝密码登录。
- **防锁死**：未绑定 Passkey / OIDC 时无法关密码登录。
- Setup / 改密要求密码 ≥8 位且含大小写、数字、特殊字符；也可用 `npm run reset-admin-password` 重置。应用本身不做登录防爆破限流；公网暴露时请在 Cloudflare 为 `/admin/api/login/*` 等路径配置 Rate Limiting。

---

## API 用户与 `/api/v1` 接口调用指南

### 管理端创建 API 用户

1. 打开主导航 **「设置」**（上方用户列表）。
2. 点击「+」添加用户，输入用户名称，并可填入该用户专属的网盘目录 ID（`path_id` / CID）；留空则使用网盘默认「云下载」目录。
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
