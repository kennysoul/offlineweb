# offlineweb

基于 Cloudflare Workers + Hono 的 115 离线下载管理服务。

## 特性

- **轻量边缘架构**：运行于 Cloudflare Workers 与 D1 数据库。
- **安全凭证代持**：115 账号 Cookie 与敏感 Token 使用 AES-GCM 加密静态持久化，出站请求统一由 Worker 代持。
- **双层权限模型**：
  - **管理端**：支持用户名/密码、Passkey（WebAuthn）与可选外部身份源（pauth），管理 115 Cookie、系统状态、API 用户及其路径配额。
  - **API 端**：普通用户或第三方工具仅使用 Bearer Token 提交离线下载任务（磁力链接/种子），无网页登录权限，强制写入指定目录。
- **公开仓库零泄露**：预置配置文件仅包含占位域名（`offline.example.com`）与零 UUID，敏感配置与私有标识通过 `.dev.vars` 及 `wrangler.local.jsonc` 隔离。

## 目录结构

```text
offlineweb/
├── src/
│   ├── index.ts              # Hono Worker 入口
│   ├── env.ts                # Worker Bindings / Env 类型定义
│   ├── lib/                  # 密码哈希、AES-GCM、会话与工具函数
│   ├── middleware/           # 管理员会话与 API Token 中间件
│   ├── routes/               # API 与管理端路由
│   └── services/             # 115 离线接口与扫码服务
├── migrations/               # D1 数据库 SQL 迁移文件
├── tests/                    # Vitest 测试套件
├── wrangler.jsonc            # 占位 Worker 配置
├── wrangler.local.jsonc.example
├── .dev.vars.example
└── README.md
```

## 开发与测试

### 准备环境

```bash
# 1. 安装依赖
npm install

# 2. 复制本地环境配置
cp .dev.vars.example .dev.vars
cp wrangler.local.jsonc.example wrangler.local.jsonc

# 3. 运行测试
npm test

# 4. 启动本地开发服务
npm run dev
```

## 部署说明

1. 创建 Cloudflare D1 数据库：
   ```bash
   npx wrangler d1 create offlineweb-db
   ```
2. 配置 `wrangler.local.jsonc` 中的真实 `database_id` 与绑定路由域名。
3. 设置生产 Secrets：
   ```bash
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put TOKEN_ENC_KEY
   ```
4. 执行数据库迁移：
   ```bash
   npx wrangler d1 migrations apply DB --remote
   ```
5. 发布服务：
   ```bash
   npx wrangler deploy --config wrangler.local.jsonc
   ```
6. 首次访问域名完成初始管理员设置向导（Setup）。
