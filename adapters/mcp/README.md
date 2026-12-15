# eventmem-mcp — the MCP adapter for eventmem

`eventmem-mcp` exposes the local [eventmem](https://github.com/wackyju2-beep/eventmem)
daemon to any Model Context Protocol client. It is a **thin HTTP proxy**: it never imports
`eventmem_core`, never opens `events.db`, and never loads an embedding or LLM model.

```
Cursor / Claude Desktop / Gemini web / any MCP client
                    │  MCP (stdio or Streamable HTTP)
                    ▼
             eventmem-mcp
                    │  POST /api/mem/recall, /events, /neighbors …
                    ▼
             eventmem daemon :9123  ──▶  events.db
```

All memory decisions (recall ranking, change detection, graph judgement, archiving) stay
inside the daemon. The adapter only translates MCP calls into data-plane calls and formats
the result for a language model.

## Read this first

- **The daemon is not installed by this package.** Install `eventmem-core` first and confirm
  `curl http://127.0.0.1:9123/api/health` reports `service: eventmem-daemon`. For a local
  explicit loopback URL the adapter can start an existing installation on demand (below).
- **The adapter should have its own virtual environment.** Installing `mcp`, `uvicorn`, and
  `starlette` into the core environment is unnecessary and makes the daemon's dependency
  surface larger.
- **Remote exposure is denied by default.** The HTTP transport binds to `127.0.0.1` only,
  refuses to start without credentials (a static Bearer token, or a configured single-user
  OAuth 2.0 provider), and validates `Host` and `Origin` headers.
- **Read-only is physical, not a runtime check.** With `--read-only`, the write tool is never
  registered, so it does not appear in `tools/list` and cannot be called.

## Install

```bash
git clone https://github.com/wackyju2-beep/eventmem.git
cd eventmem
python3 -m venv .venv-mcp
. .venv-mcp/bin/activate
pip install -e adapters/mcp
eventmem-mcp --version
```

On Windows PowerShell:

```powershell
py -3.12 -m venv .venv-mcp
.\.venv-mcp\Scripts\Activate.ps1
pip install -e .\adapters\mcp
.\.venv-mcp\Scripts\eventmem-mcp.exe --version
```

Start the daemon from its own environment (or its existing service/installer), for example:

```bash
eventmem-daemon
curl -s http://127.0.0.1:9123/api/health
```

The adapter accepts either a daemon URL (`--daemon-url`), a bearer token
(`--daemon-token` / `--daemon-token-file`), and optionally an expected `db_id`
(`--expect-db-id`). Before each data-plane request it validates `/api/health`, so pointing at the wrong
service or database fails with a readable error before any write.

### On-demand local daemon

When `--daemon-url` is an explicit plain `http://` loopback URL (default
`http://127.0.0.1:9123`) and a tool call finds it unreachable, the adapter starts the
existing local installation detached and waits up to 6 s for `/api/health` identity (and
`--expect-db-id`) validation. On Windows it runs `<root>\daemon.cmd` through
`%ComSpec% /d /c`; on POSIX it prefers `<root>/daemon.sh`, then
`<root>/venv/bin/eventmem-daemon`. `<root>` is resolved as `EVENTMEM_ROOT`,
`HERMES_HOME/eventmem`, then `~/.hermes/eventmem` (`%USERPROFILE%\.hermes\eventmem` on
Windows). The child receives `--host 127.0.0.1 --port <port> --idle-timeout 600`, gets
MCP-side `EVENTMEM_MCP_*` variables stripped, and is never started with a shell or through
`PATH`.

There is no keepalive timer: the daemon may exit after 10 minutes idle and the next tool
call wakes it again. Launch never happens for a non-loopback URL, IPv6 `::1`, `https://`,
or after an identity, auth, or HTTP error. Disable it with `--no-local-launch`,
`EVENTMEM_MCP_NO_LOCAL_LAUNCH=1`, or the shared `EVENTMEM_NO_LOCAL_LAUNCH=1`.

## Connect a local client (stdio)

Use the absolute path to the adapter environment's `eventmem-mcp` binary and keep the
daemon URL/token in `env`. Example for Cursor or Claude Desktop:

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

For a daemon started with a token:

```json
"env": {
  "EVENTMEM_MCP_AGENT": "cursor",
  "EVENTMEM_MCP_DAEMON_TOKEN_FILE": "/home/you/.hermes/eventmem/daemon.token"
}
```

Drop `--read-only` only for a client that should be allowed to write memories. The default
`agent` label is `mcp`; setting it per client (`cursor`, `claude-desktop`, …) makes the
source visible in event metadata.

## Expose it remotely (Streamable HTTP)

Start with a loopback bind and a random mount path. A high-entropy path is not a substitute
for authentication; use it only as an extra layer during a read-only trial:

```bash
export EVENTMEM_MCP_AUTH_TOKEN="$(openssl rand -hex 32)"
eventmem-mcp \
  --transport streamable-http \
  --host 127.0.0.1 \
  --port 9137 \
  --path "/$(openssl rand -hex 16)/mcp" \
  --read-only
```

The default port is **9137** (daemon 9123, DSH web 3080; 9137 is clear).
The default bind host is **127.0.0.1**; the adapter never defaults to `0.0.0.0`.

For a durable deployment put the token in a file instead of shell history:

```bash
install -d -m 700 ~/.config/eventmem
openssl rand -hex 32 > ~/.config/eventmem/mcp.token
chmod 600 ~/.config/eventmem/mcp.token

eventmem-mcp --transport streamable-http \
  --auth-token-file ~/.config/eventmem/mcp.token \
  --path /mcp
```

### Behind Tailscale Funnel

Funnel terminates HTTPS and forwards to the loopback port, preserving the public `Host`
header. Allow the tailnet hostname explicitly (wildcards are supported):

```bash
eventmem-mcp --transport streamable-http \
  --auth-token-file ~/.config/eventmem/mcp.token \
  --path /mcp \
  --allowed-hosts '*.ts.net' \
  --allowed-origins 'https://*.ts.net'

sudo tailscale funnel --bg 9137
tailscale funnel status
```

Then use:

```
https://<machine>.<tailnet>.ts.net/mcp
Authorization: Bearer <the token>
```

Notes:

- `--allowed-hosts` only needs the public proxy name. Loopback names are always allowed so
  MCP Inspector and local clients keep working.
- `--allowed-origins` is for browser-based clients that send an `Origin` header. MCP
  Inspector/CLI clients usually send no `Origin`; leave the default loopback origins unless
  a browser client needs another one.
- Funnel only forwards to a loopback listener, so do **not** change `--host` to `0.0.0.0`
  for Funnel. Use an SSH tunnel or a proper reverse proxy if you need LAN access.
- The path is case-sensitive and defaults to `/mcp`. If you use a random path, add it to the
  URL exactly; it is not published anywhere.

### OAuth 2.0 for remote clients

Some hosted MCP clients (notably Gemini web's custom connector) cannot be configured with a
static `Authorization` header and expect an OAuth 2.0 flow instead. The adapter has a
built-in **single-user** authorization server for that case. It does not use an external
IdP and stores no plaintext password or access token.

Create the client once. The password is the owner password you will type in the browser
authorization page; it is hashed with scrypt and stored in the config file.

```bash
install -d -m 700 ~/.config/eventmem
printf '%s\n' 'choose-a-long-owner-password' | \
  eventmem-mcp oauth-init \
    --public-url https://mint.tailnet.ts.net \
    --redirect-uri https://client.example/oauth/callback \
    --config ~/.config/eventmem/mcp-oauth.json \
    --password-stdin
```

`oauth-init` prints the generated `client_id` and `client_secret` **once**. `--redirect-uri`
is exact; there are no wildcard callbacks. If the client shows its callback URI, copy it
verbatim. Re-run with `--force` only to rotate credentials. The default config path is
`~/.config/eventmem/mcp-oauth.json`; the default refresh-token state path is
`~/.local/state/eventmem/mcp-oauth-state.json`.

Start the server with the same public URL and OAuth mode:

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

Give the client:

- MCP server URL: `https://mint.tailnet.ts.net/mcp`
- Authorization server: `https://mint.tailnet.ts.net`
- Client ID / Client secret printed by `oauth-init`

The discovery endpoints are public so the client can find them:

```
/.well-known/oauth-protected-resource
/.well-known/oauth-authorization-server
```

Flow details:

- Authorization-code grant with **S256 PKCE mandatory**; the `plain` method is rejected.
- Exact redirect URI match and a CSRF-bound authorization page.
- 60-second, single-use authorization codes.
- One-hour HMAC-signed access tokens and rotating, durable refresh tokens (30 days).
- Five failed password attempts trigger a 15-minute lockout.
- Scopes are fixed by the server mode: `eventmem:read` in read-only mode,
  `eventmem:read eventmem:write` otherwise. OAuth clients cannot escalate via a scope
  parameter.
- `WWW-Authenticate` points at the protected-resource metadata with
  `resource_metadata="<public-url>/.well-known/oauth-protected-resource"`.

This is deliberately a **single-owner** provider. It has no dynamic client registration,
no multi-user accounts, and no remote token revocation endpoint; rotate the client with
`oauth-init --force` and restart if a secret leaks. A phase-2 multiuser/IdP bridge can
replace `OAuthProvider` without changing the MCP transport or tools.

## Tools

The surface is deliberately small: three read-only tools plus one write tool.

| Tool | Mode | Daemon call | What it returns |
| --- | --- | --- | --- |
| `mem_recall` | read-only | `POST /api/mem/recall` | Compact event lines with `#id`, project, timestamp, status/change markers, plus a hint. `limit` caps lines (1–20); `budget_tokens` caps server rendering. |
| `mem_warmup` | read-only | `GET /api/mem/front/user` + `GET /api/mem/archive` | Resident user preferences, active project summaries, recent sessions; optionally one project's details. Falls back to the archive's preferences if the daemon reports front memory unavailable (503). |
| `mem_trace` | read-only | `POST /api/mem/neighbors` | The event's graph neighborhood: who changed it, what it negated, adjacent same-session events. Requires a concrete `#id`. |
| `evt_add` | write (absent in `--read-only`) | `POST /api/mem/events`, then optional `POST /api/mem/links` | New event id and applied links. The daemon runs its normal change-judgement and archiving path. |

`evt_add` forces the configured `agent` as the event source (`agent="mcp"` by default) and
prefixes an optional `session` as `agent:session`, so different clients cannot collide in
recall session state. It does not accept an arbitrary agent string from the caller.

The tools return plain text, not large JSON blobs. Daemon failures become short, readable
tool errors (`daemon unavailable`, `daemon timeout`, `HTTP 503: …`); Python tracebacks are
not returned to the client.

## Configuration

Every option has an `EVENTMEM_MCP_*` environment variable and a CLI flag. CLI wins when
both are present; token-file flags win over inline token flags.

| Variable | CLI | Default | Purpose |
| --- | --- | --- | --- |
| `EVENTMEM_MCP_TRANSPORT` | `--transport` | `stdio` | `stdio` or `streamable-http` |
| `EVENTMEM_MCP_READ_ONLY` | `--read-only` / `--no-read-only` | off | Do not register `evt_add` |
| `EVENTMEM_MCP_DAEMON_URL` | `--daemon-url` | `http://127.0.0.1:9123` | Daemon base URL |
| `EVENTMEM_MCP_DAEMON_TOKEN` | `--daemon-token` | — | Daemon bearer token |
| `EVENTMEM_MCP_DAEMON_TOKEN_FILE` | `--daemon-token-file` | — | Read daemon token from a file |
| `EVENTMEM_MCP_EXPECT_DB_ID` | `--expect-db-id` | — | Reject a daemon with another `db_id` |
| `EVENTMEM_MCP_TIMEOUT` | `--timeout` | `8` | Per-request timeout (seconds) |
| `EVENTMEM_MCP_NO_LOCAL_LAUNCH` | `--no-local-launch` | off | Never start the local daemon on demand; shared `EVENTMEM_NO_LOCAL_LAUNCH=1` also disables it |
| `EVENTMEM_MCP_AGENT` | `--agent` | `mcp` | Source label for writes |
| `EVENTMEM_MCP_HOST` | `--host` | `127.0.0.1` | HTTP bind host |
| `EVENTMEM_MCP_PORT` | `--port` | `9137` | HTTP bind port |
| `EVENTMEM_MCP_PATH` | `--path` | `/mcp` | HTTP mount path |
| `EVENTMEM_MCP_AUTH_MODE` | `--auth-mode` | `bearer` | `bearer` or `oauth` |
| `EVENTMEM_MCP_AUTH_TOKEN` | `--auth-token` | — | Static Bearer token (required in `bearer` mode) |
| `EVENTMEM_MCP_AUTH_TOKEN_FILE` | `--auth-token-file` | — | Read the Bearer token from a file |
| `EVENTMEM_MCP_PUBLIC_URL` | `--public-url` | — | Public HTTPS origin for OAuth metadata (required in `oauth` mode) |
| `EVENTMEM_MCP_OAUTH_CONFIG` | `--oauth-config` | `~/.config/eventmem/mcp-oauth.json` | OAuth client/signing/password config |
| `EVENTMEM_MCP_OAUTH_STATE` | `--oauth-state` | `~/.local/state/eventmem/mcp-oauth-state.json` | Durable refresh-token state |
| `EVENTMEM_MCP_STATELESS_HTTP` | `--stateless-http` / `--no-stateless-http` | on | Do not require `Mcp-Session-Id` |
| `EVENTMEM_MCP_JSON_RESPONSE` | `--json-response` / `--no-json-response` | off | Reply with JSON instead of SSE |
| `EVENTMEM_MCP_ALLOWED_HOSTS` | `--allowed-hosts` | loopback | Extra `Host` patterns, comma-separated or repeatable |
| `EVENTMEM_MCP_ALLOWED_ORIGINS` | `--allowed-origins` | loopback | Extra `Origin` patterns |
| `EVENTMEM_MCP_LOG_LEVEL` | `--log-level` | `INFO` | Log verbosity on stderr |

## Security

- **Read-only isolation.** `Settings.read_only` is checked while the server is built; the
  write decorator is simply never called. This is stronger than rejecting calls at runtime.
- **Static Bearer auth (`bearer` mode).** HTTP mode refuses to start without
  `EVENTMEM_MCP_AUTH_TOKEN` or `--auth-token-file`. Comparison uses `hmac.compare_digest`
  over UTF-8 bytes; the token is never logged. `WWW-Authenticate: Bearer
  realm="eventmem-mcp"` is returned on 401.
- **DNS-rebinding / proxy Host checks.** Custom middleware validates `Host` and `Origin`
  against allowlists that support `*.example.com`, optional `:*` ports, IPv6 bracket
  notation, and loopback defaults. Bad `Host` → `421`; bad `Origin` → `403`. When a
  wildcard pattern is configured, the SDK's own rebinding protection is disabled and
  replaced by this middleware so wildcard reverse-proxy hosts can be configured
  deliberately. OAuth mode always uses this middleware, including for the public
  discovery/authorization/token routes that live outside the SDK's MCP endpoint.
- **Auth before Host checks.** An unauthenticated request with a forged `Host` gets `401`,
  not `421`, so it cannot probe which proxy hostnames are configured.
- **Log redaction.** Access logs are disabled (`access_log=False`, `uvicorn.access` muted).
  The adapter's stderr formatter removes `Authorization`/`Proxy-Authorization` values,
  `token`/`key`/`secret`/`password` query values, and the configured custom path from
  messages and tracebacks. Tool logs record only operation names, daemon error kinds, and
  status codes—not memory text, queries, or tokens.
- **Single-user OAuth 2.0 (`oauth` mode).** The authorization server lives in
  `eventmem_mcp.oauth`; `AuthMiddleware` still sees only the one-method `Authenticator`
  protocol, so the transport and tools are unchanged. Passwords use stdlib scrypt; access
  tokens are HMAC-SHA256 signed and validated with `hmac.compare_digest`; authorization
  codes require S256 PKCE, are single-use and expire after 60 seconds; refresh tokens are
  rotating, hashed at rest, and persisted atomically with mode `0600`. The authorization
  page enforces a CSRF token and exact redirect URI. OAuth endpoints are explicit leaves
  outside the MCP path (no catch-all prefix), and the MCP path remains protected.

## Verify with MCP Inspector

With the adapter installed and the daemon running:

```bash
# stdio, read-only
npx @modelcontextprotocol/inspector --cli eventmem-mcp --read-only --method tools/list

# Streamable HTTP (use your token and path)
EVENTMEM_MCP_AUTH_TOKEN="$(cat ~/.config/eventmem/mcp.token)"
npx @modelcontextprotocol/inspector --cli \
  --transport http \
  --server-url http://127.0.0.1:9137/mcp \
  --header "Authorization: Bearer $EVENTMEM_MCP_AUTH_TOKEN" \
  --method tools/list
```

For the interactive UI:

```bash
npx @modelcontextprotocol/inspector
```

Choose **Streamable HTTP**, enter `http://127.0.0.1:9137/mcp`, and add the
`Authorization: Bearer …` header. For stdio, set the command to `eventmem-mcp` and add
`--read-only`.

## Tests

The adapter tests are plain `unittest` scripts; they use `httpx.MockTransport`, never the
real daemon or database, and skip if `mcp` is not installed.

```bash
. .venv-mcp/bin/activate
python tests/test_mcp_adapter.py
python tests/test_mcp_http.py
python tests/test_mcp_oauth.py
```

From the repository root, the normal CI loop picks them up:

```bash
for t in tests/test_*.py; do python "$t" || exit 1; done
```

## Limitations / phase 2

- No MCP resources or prompts yet; only tools.
- OAuth is single-owner and has no dynamic client registration, multi-user accounts, token
  revocation endpoint, or callback wildcards. Those are deliberate phase-2 items; the
  `OAuthProvider`/`Authenticator` seam is the insertion point.
- `mem_trace` is the graph/change-history surface. The daemon also has
  `GET /api/mem/events/{id}` for one event's detail, but the adapter does not add a fifth
  tool for it; `mem_recall` plus `mem_trace` cover the common cases without inventing a
  database query in the adapter. An event-detail tool is a reasonable phase-2 addition.
- The adapter is a separate Python process per client. That is intentional (no model
  duplication), but it means N clients → N small `httpx` clients, all sharing the daemon.
- The daemon API is the compatibility boundary. This adapter does not require changes to
  `core/`.
