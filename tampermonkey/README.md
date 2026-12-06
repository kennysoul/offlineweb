# ofd（Offlineweb 油猴脚本）

识别网页上的磁力 / ed2k / `.torrent` 链接，以及 115 Plus 同款站点规则（如论坛附件、`sidhub.cc` 识别脚本），一键提交到 Offlineweb。

## 安装

1. 安装 [Tampermonkey](https://www.tampermonkey.net/) / Violentmonkey
2. 打开本目录的 [`offlineweb.user.js`](./offlineweb.user.js)，或从你的 Git 托管 raw 地址安装（路径：`tampermonkey/offlineweb.user.js`）
3. 打开任意网页后：油猴 / Stay 脚本菜单 → **ofd 设置**，或**长按**页内蓝色 **ofd** 按钮，填写 URL（如 `https://offline.example.com`）与 API Token
4. 未配置时右下角会出现 **ofd 配置** 浮动钮并自动弹面板一次；**保存后浮动钮消失**

### Stay（iOS Safari）

1. 脚本详情页把开关打开  
2. Safari → 扩展 → Stay 开着，并对目标站允许访问  
3. 未配置：右下角「ofd 配置」；已配置要改：长按任意 **ofd** 按钮，或 Stay 菜单 → **ofd 设置**

## 用法

- 页面中匹配到的链接旁会出现蓝色 **ofd** 按钮（样式对齐 115 Plus 的「115」按钮；站点规则匹配为橙色）
- 短按 **ofd** 提交；长按 **ofd** 打开设置
- **默认劫持** magnet / ed2k 点击：提交离线并复制链接到剪贴板（设置里可关）；关闭后只靠 ofd 按钮
- 未配置时短按 ofd / 磁力也会打开设置面板；CID 使用账号绑定目录（脚本不改 CID）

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
