# eventmem-mcp — eventmem 的 MCP 适配器

`eventmem-mcp` 把本机 [eventmem](https://github.com/wackyju2-beep/eventmem) Daemon 暴露给任意
Model Context Protocol 客户端。它是一个**纯 HTTP 薄壳**：不 import `eventmem_core`、不打开
`events.db`、不加载 Embedding/LLM 模型。

```
Cursor / Claude Desktop / Gemini 网页版 / 任意 MCP 客户端
                    │  MCP（stdio 或 Streamable HTTP）
                    ▼
             eventmem-mcp
                    │  POST /api/mem/recall、/events、/neighbors …
                    ▼
             eventmem daemon :9123  ──▶  events.db
```

召回排序、变更判定、关系判断、归档全部留在 Daemon；适配器只做 MCP 调用到数据面调用的转换，
以及把结果整理成适合 LLM 阅读的紧凑文本。

## 先读这里

- **本包不安装 Daemon。** 先安装 `eventmem-core`，并确认
  `curl http://127.0.0.1:9123/api/health` 返回 `service: eventmem-daemon`。对本地显式
  loopback 地址，适配器可以按需拉起已有安装（见下文）。
- **适配器使用独立虚拟环境。** 不要把 `mcp`、`uvicorn`、`starlette` 装进 core 环境，避免
  扩大 Daemon 的依赖面。
- **远程默认不可达。** HTTP 模式只绑 `127.0.0.1`，没有凭据（静态 Bearer Token，或配置好的
  单用户 OAuth 2.0）就拒绝启动，并校验 `Host` / `Origin`。
- **只读是物理隔离，不是运行时判断。** `--read-only` 下写入 Tool 根本不注册，不会出现在
  `tools/list`，也无法被调用。

## 安装

```bash
git clone https://github.com/wackyju2-beep/eventmem.git
cd eventmem
python3 -m venv .venv-mcp
. .venv-mcp/bin/activate
pip install -e adapters/mcp
eventmem-mcp --version
```

Windows PowerShell：

```powershell
py -3.12 -m venv .venv-mcp
.\.venv-mcp\Scripts\Activate.ps1
pip install -e .\adapters\mcp
.\.venv-mcp\Scripts\eventmem-mcp.exe --version
```

Daemon 用原环境或原服务启动，例如：

```bash
eventmem-daemon
curl -s http://127.0.0.1:9123/api/health
```

适配器支持 `--daemon-url`、`--daemon-token` / `--daemon-token-file`，以及可选的
`--expect-db-id`。每次数据面请求前都会校验 `/api/health`；连错服务或连错库会在任何写入之前以可读错误
失败。

### 本地 Daemon 按需拉起

当 `--daemon-url` 是显式普通 `http://` loopback 地址（默认 `http://127.0.0.1:9123`），
且 Tool 调用发现连不上时，适配器会以 detached 方式启动已有本地安装，并最多等待 6 秒让
`/api/health` 通过身份校验（以及 `--expect-db-id`）。Windows 通过 `%ComSpec% /d /c` 执行
`<root>\daemon.cmd`；POSIX 优先 `<root>/daemon.sh`，其次
`<root>/venv/bin/eventmem-daemon`。`<root>` 依次取 `EVENTMEM_ROOT`、
`HERMES_HOME/eventmem`、`~/.hermes/eventmem`（Windows 为
`%USERPROFILE%\.hermes\eventmem`）。子进程参数为
`--host 127.0.0.1 --port <port> --idle-timeout 600`，环境变量会去掉 MCP 侧的
`EVENTMEM_MCP_*`，不使用 shell，也不走 `PATH` 查找。

适配器不保留 keepalive 定时器：Daemon 空闲 10 分钟后可以自行退出，下一次 Tool 调用会再次唤醒。
非 loopback 地址、IPv6 `::1`、`https://`，以及身份/鉴权/HTTP 错误都不会触发拉起。可用
`--no-local-launch`、`EVENTMEM_MCP_NO_LOCAL_LAUNCH=1` 或共享的
`EVENTMEM_NO_LOCAL_LAUNCH=1` 关闭该能力。

## 本地客户端（stdio）

MCP 配置里的 `command` 用适配器虚拟环境中 `eventmem-mcp` 的绝对路径，把 Daemon 地址/Token
放进 `env`。Cursor / Claude Desktop 示例：

```json
{
  "mcpServers": {
    "eventmem": {
      "command": "/home/you/eventmem/.venv-mcp/bin/eventmem-mcp",
      "args": ["--read-only"],
      "env": {
        "EVENTMEM_MCP_AGENT": "cursor"
      }
    }
  }
}
```

如果 Daemon 开了 Token：

```json
"env": {
  "EVENTMEM_MCP_AGENT": "cursor",
  "EVENTMEM_MCP_DAEMON_TOKEN_FILE": "/home/you/.hermes/eventmem/daemon.token"
}
```

只有确实需要写入的客户端才去掉 `--read-only`。默认 `agent` 是 `mcp`；按客户端设置
（`cursor`、`claude-desktop` 等）能让事件元数据看出写入来源。

## 远程接入（Streamable HTTP）

先用 loopback + 随机路径启动。随机路径不能代替鉴权；只读联调时可作为额外一层防护：

```bash
export EVENTMEM_MCP_AUTH_TOKEN="$(openssl rand -hex 32)"
eventmem-mcp \
  --transport streamable-http \
  --host 127.0.0.1 \
  --port 9137 \
  --path "/$(openssl rand -hex 16)/mcp" \
  --read-only
```

默认端口 **9137**（Daemon 9123、DSH Web 3080；9137 未占用）。默认绑定 **127.0.0.1**，不会默认
绑 `0.0.0.0`。

长期使用把 Token 放文件里，别留在 shell history：

```bash
install -d -m 700 ~/.config/eventmem
openssl rand -hex 32 > ~/.config/eventmem/mcp.token
chmod 600 ~/.config/eventmem/mcp.token

eventmem-mcp --transport streamable-http \
  --auth-token-file ~/.config/eventmem/mcp.token \
  --path /mcp
```

### 放在 Tailscale Funnel 后面

Funnel 负责 HTTPS，转发到 loopback 端口，并保留公网 `Host`。显式放行 tailnet 域名（支持通配符）：

```bash
eventmem-mcp --transport streamable-http \
  --auth-token-file ~/.config/eventmem/mcp.token \
  --path /mcp \
  --allowed-hosts '*.ts.net' \
  --allowed-origins 'https://*.ts.net'

sudo tailscale funnel --bg 9137
tailscale funnel status
```

客户端使用：

```
https://<machine>.<tailnet>.ts.net/mcp
Authorization: Bearer <token>
```

说明：

- `--allowed-hosts` 只需公网反代域名；localhost/127.0.0.1 始终允许，保证 MCP Inspector 和本地
  客户端可用。
- `--allowed-origins` 面向会发 `Origin` 的浏览器客户端。MCP Inspector/CLI 通常不发 `Origin`；
  没有浏览器客户端就不要随意放宽。
- Funnel 只转发 loopback，所以**不要**为了 Funnel 把 `--host` 改成 `0.0.0.0`。需要局域网访问
  时用 SSH 隧道或正规反代。
- 路径区分大小写，默认 `/mcp`；用了随机路径就把它原样拼进 URL。

### OAuth 2.0（远程托管客户端）

部分托管 MCP 客户端（典型是 Gemini 网页版自定义连接器）不能设置静态 `Authorization` 头，
只接受 OAuth 2.0。适配器内置一个**单用户**授权服务器，不依赖外部 IdP，不存明文密码或
Access Token。

一次性生成客户端配置。这里的密码是稍后浏览器授权页要输入的“所有者密码”，用 scrypt
哈希后保存：

```bash
install -d -m 700 ~/.config/eventmem
printf '%s\n' 'choose-a-long-owner-password' | \
  eventmem-mcp oauth-init \
    --public-url https://mint.tailnet.ts.net \
    --redirect-uri https://client.example/oauth/callback \
    --config ~/.config/eventmem/mcp-oauth.json \
    --password-stdin
```

`oauth-init` 只打印一次 `client_id` / `client_secret`。`--redirect-uri` 必须精确匹配，不支持
通配回调；客户端显示回调 URI 时原样抄过来。只有轮换凭据时才加 `--force`。默认配置文件是
`~/.config/eventmem/mcp-oauth.json`，刷新 Token 状态默认在
`~/.local/state/eventmem/mcp-oauth-state.json`。

启动时使用同一个公网 URL 和 OAuth 模式：

```bash
eventmem-mcp \
  --transport streamable-http \
  --auth-mode oauth \
  --public-url https://mint.tailnet.ts.net \
  --path /mcp \
  --allowed-hosts '*.ts.net' \
  --allowed-origins 'https://*.ts.net' \
  --read-only
```

给客户端的配置：

- MCP Server URL：`https://mint.tailnet.ts.net/mcp`
- Authorization Server：`https://mint.tailnet.ts.net`
- `oauth-init` 打印的 Client ID / Client Secret

发现端点公开，客户端可自动读取：

```
/.well-known/oauth-protected-resource
/.well-known/oauth-authorization-server
```

流程约束：

- 授权码模式，**强制 S256 PKCE**，拒绝 `plain`。
- 回调 URI 精确匹配；授权页带 CSRF 绑定。
- 授权码 60 秒过期且只能用一次。
- Access Token 为 1 小时 HMAC 签名令牌；Refresh Token 30 天、轮换、哈希后原子落盘。
- 密码连续失败 5 次锁定 15 分钟。
- Scope 由服务端只读状态固定：只读模式 `eventmem:read`，否则
  `eventmem:read eventmem:write`；客户端不能通过 `scope` 参数提权。
- 401 的 `WWW-Authenticate` 带
  `resource_metadata="<public-url>/.well-known/oauth-protected-resource"`。

这是**单所有者**实现：没有动态客户端注册、多用户账号、远程 Token 吊销端点，也不支持回调
通配符。凭据泄漏时用 `oauth-init --force` 轮换并重启。二期接 IdP/多用户时，替换
`OAuthProvider` 即可，不需要动 MCP transport 或 tools。

## Tools

工具面刻意很小：3 个只读 + 1 个写入。

| Tool | 模式 | Daemon 调用 | 返回 |
| --- | --- | --- | --- |
| `mem_recall` | 只读 | `POST /api/mem/recall` | 带 `#id`、项目、时间、状态/变更标记的紧凑事件行，附 hint。`limit` 限制行数（1–20），`budget_tokens` 限制服务端渲染预算。 |
| `mem_warmup` | 只读 | `GET /api/mem/front/user` + `GET /api/mem/archive` | 用户常驻偏好、活跃项目摘要、最近会话；可只取一个项目的详情。Daemon 报告 front memory 不可用（503）时回退到归档偏好。 |
| `mem_trace` | 只读 | `POST /api/mem/neighbors` | 事件在图里的邻居：谁改变了它、它否定了谁、同会话前后事件。必须提供具体 `#id`。 |
| `evt_add` | 写入（`--read-only` 下不存在） | `POST /api/mem/events`，随后可选 `POST /api/mem/links` | 新事件 id 与已建立的关联。走 Daemon 原有变更判定与归档流程。 |

`evt_add` 强制用配置的 `agent` 作为事件来源（默认 `agent="mcp"`）；可选 `session` 会写成
`agent:session`，避免不同客户端在召回会话状态里互相串。它不接受调用方任意指定 agent。

工具返回的是纯文本，不是大 JSON。Daemon 失败会转成简短可读错误（`daemon unavailable`、
`daemon timeout`、`HTTP 503: …`），不会把 Python Traceback 返回给客户端。

## 配置

每个选项都有 `EVENTMEM_MCP_*` 环境变量和 CLI 参数。两者同时存在时 CLI 优先；Token 文件参数
优先于内联 Token 参数。

| 环境变量 | CLI | 默认 | 作用 |
| --- | --- | --- | --- |
| `EVENTMEM_MCP_TRANSPORT` | `--transport` | `stdio` | `stdio` 或 `streamable-http` |
| `EVENTMEM_MCP_READ_ONLY` | `--read-only` / `--no-read-only` | 关 | 不注册 `evt_add` |
| `EVENTMEM_MCP_DAEMON_URL` | `--daemon-url` | `http://127.0.0.1:9123` | Daemon 地址 |
| `EVENTMEM_MCP_DAEMON_TOKEN` | `--daemon-token` | — | Daemon Bearer Token |
| `EVENTMEM_MCP_DAEMON_TOKEN_FILE` | `--daemon-token-file` | — | 从文件读 Daemon Token |
| `EVENTMEM_MCP_EXPECT_DB_ID` | `--expect-db-id` | — | `db_id` 不一致时拒绝 |
| `EVENTMEM_MCP_TIMEOUT` | `--timeout` | `8` | 单请求超时（秒） |
| `EVENTMEM_MCP_NO_LOCAL_LAUNCH` | `--no-local-launch` | 关 | 禁止按需拉起本地 Daemon；共享的 `EVENTMEM_NO_LOCAL_LAUNCH=1` 同样生效 |
| `EVENTMEM_MCP_AGENT` | `--agent` | `mcp` | 写入来源标签 |
| `EVENTMEM_MCP_HOST` | `--host` | `127.0.0.1` | HTTP 绑定地址 |
| `EVENTMEM_MCP_PORT` | `--port` | `9137` | HTTP 绑定端口 |
| `EVENTMEM_MCP_PATH` | `--path` | `/mcp` | HTTP 挂载路径 |
| `EVENTMEM_MCP_AUTH_MODE` | `--auth-mode` | `bearer` | `bearer` 或 `oauth` |
| `EVENTMEM_MCP_AUTH_TOKEN` | `--auth-token` | — | 静态 Bearer Token（`bearer` 模式必填） |
| `EVENTMEM_MCP_AUTH_TOKEN_FILE` | `--auth-token-file` | — | 从文件读 Bearer Token |
| `EVENTMEM_MCP_PUBLIC_URL` | `--public-url` | — | OAuth 元数据用的公网 HTTPS 地址（`oauth` 模式必填） |
| `EVENTMEM_MCP_OAUTH_CONFIG` | `--oauth-config` | `~/.config/eventmem/mcp-oauth.json` | OAuth 客户端/签名/密码配置 |
| `EVENTMEM_MCP_OAUTH_STATE` | `--oauth-state` | `~/.local/state/eventmem/mcp-oauth-state.json` | Refresh Token 持久状态 |
| `EVENTMEM_MCP_STATELESS_HTTP` | `--stateless-http` / `--no-stateless-http` | 开 | 不要求 `Mcp-Session-Id` |
| `EVENTMEM_MCP_JSON_RESPONSE` | `--json-response` / `--no-json-response` | 关 | 用 JSON 而非 SSE 回复 |
| `EVENTMEM_MCP_ALLOWED_HOSTS` | `--allowed-hosts` | loopback | 额外 `Host` 模式，逗号分隔或重复传 |
| `EVENTMEM_MCP_ALLOWED_ORIGINS` | `--allowed-origins` | loopback | 额外 `Origin` 模式 |
| `EVENTMEM_MCP_LOG_LEVEL` | `--log-level` | `INFO` | stderr 日志级别 |

## 安全

- **只读隔离。** `Settings.read_only` 在构建 Server 时判断，写入装饰器根本不会被调用，比运行时
  拒绝调用更硬。
- **静态 Bearer 鉴权（`bearer` 模式）。** HTTP 模式没有 `EVENTMEM_MCP_AUTH_TOKEN` 或
  `--auth-token-file` 就拒绝启动。比较使用 `hmac.compare_digest`（UTF-8 bytes），Token
  不落日志；401 返回 `WWW-Authenticate: Bearer realm="eventmem-mcp"`。
- **DNS Rebinding / 反代 Host 校验。** 自定义中间件对 `Host` / `Origin` 做 allowlist 校验，
  支持 `*.example.com`、可选 `:*` 端口、IPv6 方括号和 loopback 默认值。Host 不合法 → `421`，
  Origin 不合法 → `403`。配置了通配模式时，SDK 自带 rebinding 保护会替换成这个中间件，以便显式
  配置通配反代域名。OAuth 模式无条件使用该中间件，包括位于 SDK MCP 端点之外的公开
  discovery / authorization / token 路由。
- **先鉴权后 Host 校验。** 未认证请求伪造 `Host` 得到 `401` 而不是 `421`，无法探测哪些反代域名
  被允许。
- **日志脱敏。** 关闭访问日志（`access_log=False`、`uvicorn.access` 静音）；stderr formatter 会
  删除 `Authorization`/`Proxy-Authorization` 值、`token`/`key`/`secret`/`password` 查询值，以及
  自定义路径。工具日志只记录操作名、Daemon 错误类型和状态码，不记录记忆正文、查询或 Token。
- **单用户 OAuth 2.0（`oauth` 模式）。** 授权服务器在 `eventmem_mcp.oauth`；`AuthMiddleware`
  仍只依赖单方法 `Authenticator` 协议，transport 和 tools 不变。密码用 stdlib scrypt；
  Access Token 用 HMAC-SHA256 签名、`hmac.compare_digest` 校验；授权码要求 S256 PKCE、
  单次使用、60 秒过期；Refresh Token 轮换、哈希落盘、原子写且权限 `0600`；授权页有 CSRF
  Token 和精确回调校验。OAuth 端点都是 MCP 路径之外的显式叶子路由（没有 catch-all 前缀），
  MCP 路径仍然受保护。

## 用 MCP Inspector 验活

适配器已安装、Daemon 已启动后：

```bash
# stdio，只读
npx @modelcontextprotocol/inspector --cli eventmem-mcp --read-only --method tools/list

# Streamable HTTP（换成你的 Token 和路径）
EVENTMEM_MCP_AUTH_TOKEN="$(cat ~/.config/eventmem/mcp.token)"
npx @modelcontextprotocol/inspector --cli \
  --transport http \
  --server-url http://127.0.0.1:9137/mcp \
  --header "Authorization: Bearer $EVENTMEM_MCP_AUTH_TOKEN" \
  --method tools/list
```

交互 UI：

```bash
npx @modelcontextprotocol/inspector
```

Transport 选 **Streamable HTTP**，URL 填 `http://127.0.0.1:9137/mcp`，Header 加
`Authorization: Bearer …`。stdio 则把命令设为 `eventmem-mcp`，参数加 `--read-only`。

## 测试

适配器测试是普通 `unittest` 脚本，用 `httpx.MockTransport`，不碰真实 Daemon/数据库；没装 `mcp`
时自动 skip。

```bash
. .venv-mcp/bin/activate
python tests/test_mcp_adapter.py
python tests/test_mcp_http.py
python tests/test_mcp_oauth.py
```

仓库 CI 的循环会自动发现它们：

```bash
for t in tests/test_*.py; do python "$t" || exit 1; done
```

## 遗留项 / 二期

- 暂时只有 Tools，没有 MCP resources / prompts。
- OAuth 是单所有者实现，没有动态客户端注册、多用户账号、Token 吊销端点，也不支持回调
  通配符；这些是明确的二期项，扩展点在 `OAuthProvider` / `Authenticator`。
- `mem_trace` 是图/变更历史入口。Daemon 还有 `GET /api/mem/events/{id}` 可查单个事件详情，
  但适配器没有为此增加第五个 Tool；`mem_recall` + `mem_trace` 覆盖常见场景，不在适配器里
  伪造数据库查询。事件详情 Tool 适合作为二期增量。
- 每个客户端一个独立 Python 进程；这是有意为之（不重复加载模型），代价是 N 个客户端有 N 个
  小 `httpx` client，共享同一个 Daemon。
- 兼容边界就是 Daemon API；本适配器不需要改 `core/`。
