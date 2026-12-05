export default function HelpPage() {
  const origin = "https://offline.example.com";
  const token = "YOUR_API_TOKEN";

  return (
    <div className="stack">
      <section className="panel">
        <h2>API 说明</h2>
        <p className="muted">
          对外接口前缀 <code>/api/v1</code>，使用 Bearer Token。若用户绑定了{" "}
          <code>path_id</code> 则强制写入该 CID；留空则不传路径，由 115
          落到官方默认「云下载」。客户端不可覆盖路径。示例主机一律{" "}
          <code>offline.example.com</code>。
        </p>
        <ul className="muted">
          <li>
            <code>GET /api/v1/me</code> — 当前用户
          </li>
          <li>
            <code>POST /api/v1/tasks</code> — JSON <code>{`{ "url": "..." }`}</code>
          </li>
          <li>
            <code>POST /api/v1/tasks/torrent</code> — multipart 字段{" "}
            <code>file</code>
          </li>
        </ul>
      </section>

      <section className="panel">
        <h2>curl 示例</h2>
        <pre>{`# 查看当前用户
curl -sS ${origin}/api/v1/me \\
  -H "Authorization: Bearer ${token}"

# 提交 magnet / 链接
curl -sS ${origin}/api/v1/tasks \\
  -H "Authorization: Bearer ${token}" \\
  -H "Content-Type: application/json" \\
  -d '{"url":"magnet:?xt=urn:btih:EXAMPLEHASH"}'

# 提交种子（服务端转 magnet，不上传 .torrent 到 115）
curl -sS ${origin}/api/v1/tasks/torrent \\
  -H "Authorization: Bearer ${token}" \\
  -F "file=@/path/to/example.torrent"`}</pre>
      </section>

      <section className="panel">
        <h2>管理端说明</h2>
        <p className="muted">
          管理员用本站 session（密码 / Passkey / OIDC）。API Token 不能访问管理
          HTML 或 <code>/admin/api/*</code>。网关若做 forward_auth，请放行{" "}
          <code>/api*</code> 由本应用校验 Token。
        </p>
      </section>
    </div>
  );
}
