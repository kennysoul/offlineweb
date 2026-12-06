import { useState } from "react";
import {
  buildTemplateOfflineSkillMd,
  downloadTextFile,
} from "../lib/offline-skill";

export default function HelpPage() {
  const origin = window.location.origin;
  const [msg, setMsg] = useState("");

  function downloadTemplateSkill() {
    const md = buildTemplateOfflineSkillMd();
    downloadTextFile("offline-task-SKILL.md", md);
    setMsg("已下载脱敏模板，请自行填写网站地址与 API Token");
  }

  return (
    <div className="stack">
      <section className="panel">
        <h2>辅助工具</h2>
        <p className="muted">
          这里提供给 AI 助手用的 Skill
          模板（不含密钥）。填好网站地址和 Token 后即可使用。需要已填好自己
          Token 的完整版，请到「设置」下载。
        </p>
        <ul className="muted">
          <li>
            浏览器油猴脚本 ofd —{" "}
            <a
              href="https://greasyfork.org/zh-CN/scripts/609311-ofd"
              target="_blank"
              rel="noreferrer"
            >
              Greasy Fork 安装
            </a>
            （Tampermonkey / Stay；安装后用脚本菜单「ofd 设置」填写本站 URL 与 API
            Token，未配置时才会出现页内配置入口。为安全起见不提供已配置好的脚本下载）
          </li>
          <li>
            AI 助手 Skill（脱敏模板）—{" "}
            <button
              type="button"
              className="secondary btn-compact"
              onClick={downloadTemplateSkill}
            >
              下载 Skill（.md）
            </button>
          </li>
        </ul>
        <p className="muted">
          文件名：<code>offline-task-SKILL.md</code>
          。模板里用占位符，不含真实 Token。
        </p>
        {msg ? <div className="msg ok">{msg}</div> : null}
      </section>

      <section className="panel">
        <h2>通过Token提交任务</h2>
        <p className="muted">
          管理员会给你一串 API Token。把它当成「钥匙」：别人拿到也能用你的额度提交下载，请妥善保管，不要发到公开地方。
        </p>
        <p className="muted">
          主目录（CID）由管理员绑定；提交时可加二级路径（字段{" "}
          <code>path</code> / <code>savepath</code>），文件落到{" "}
          <code>CID/二级路径</code>
          。未绑 CID 时进网盘默认「云下载」。
        </p>
        <p className="muted">
          当前站点：<code>{origin}</code>。如果习惯用终端，把下面命令里的 Token
          换成自己的即可。
        </p>

        <p className="muted">1）看看自己的账号信息</p>
        <pre>{`curl -sS ${origin}/api/v1/me \\
  -H "Authorization: Bearer 你的Token"`}</pre>

        <p className="muted">
          2）提交一条磁力或下载链接（可选 <code>path</code>：落到绑定 CID
          下的子目录，例如 <code>CID/My Folder</code>）
        </p>
        <pre>{`curl -sS ${origin}/api/v1/tasks \\
  -H "Authorization: Bearer 你的Token" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"magnet:?xt=urn:btih:这里换成真实hash","path":"My Folder"}'`}</pre>

        <p className="muted">3）提交本地种子文件（.torrent）</p>
        <pre>{`curl -sS ${origin}/api/v1/tasks/torrent \\
  -H "Authorization: Bearer 你的Token" \\
  -F "file=@/路径/示例.torrent" \\
  -F "path=My Folder"`}</pre>

        <p className="muted">
          返回里看到 <code>ok: true</code>{" "}
          就表示已经提交成功；之后可在「任务」页刷新查看进度。
        </p>
      </section>
    </div>
  );
}
