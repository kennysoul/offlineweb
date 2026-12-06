# Offlineweb 油猴脚本

识别网页上的磁力 / ed2k / `.torrent` 链接，以及 115 Plus 同款站点规则（如论坛附件、`sidhub.cc` 识别脚本），一键提交到 Offlineweb。

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) / Violentmonkey
2. 打开本目录的 [`offlineweb.user.js`](./offlineweb.user.js)，或用 raw 链接安装：
   - `https://greasyfork.org/scripts/609311-ofd`
3. 打开任意网页后：
   - **推荐**：点页面右下角浮动按钮 **ofd 设置** / **ofd 配置**
   - 或油猴 / Stay 脚本菜单 → **Offlineweb 设置**
   - 填写 URL（如 `https://offline.example.com`）与 API Token（Offlineweb「设置」页复制）

### Stay（iOS Safari）

1. 脚本详情页把开关打开  
2. Safari → 扩展 → Stay 开着，并对目标站允许访问  
3. Stay 的 GM 菜单在扩展弹层里，不好找；**用右下角「ofd 设置」即可**  
4. 未配置时脚本会自动弹出设置面板一次

## 用法

- 页面中匹配到的链接旁会出现蓝色 **ofd** 按钮（样式对齐 115 Plus 的「115」按钮；站点规则匹配为橙色）
- 点击即 `POST /api/v1/tasks` 或 `/api/v1/tasks/torrent`
- 未配置时点 ofd / 浮动按钮会打开设置面板；CID 使用账号绑定目录（脚本不改 CID）

## 识别范围（对齐 115 Plus evo）

- `magnet:?xt=urn:btih:…`、纯 hash、文本中的 magnet
- `ed2k://|file|…`
- `.torrent` 直链（下载后上传给 Offlineweb 转换）
- 默认站点规则：`mod=attachment&aid`、`attach-download`
- 默认识别脚本：`sidhub.cc`
- 白名单域名不跑站点规则：apple / github / google / microsoft / youtube

## 说明

- 不读取 Offlineweb 站内页、不注入 115.com
- Token 仅存在油猴本地存储（`GM_setValue`），请勿分享脚本导出备份里的机密
