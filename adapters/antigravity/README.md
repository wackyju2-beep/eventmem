# eventmem Antigravity Adapter (`adapters/antigravity/`)

Antigravity 宿主的 `eventmem` 适配器：**零外部依赖、纯 HTTP 客户端**，只访问 daemon 数据面 `/api/mem/*`。不 `import eventmem_core`、不打开 `events.db`、不启动第二个 daemon/worker。

```text
Antigravity App / CLI / IDE
  ├── MCP stdio (scripts/mcp-server.mjs)   ──┐
  └── Lifecycle hooks (scripts/hook.mjs)   ──┼── HTTP (loopback) ── eventmem daemon :9123 ── events.db
        └── detached extract-worker.mjs ─────┘     (同机直连，跨机走 SSH 隧道)
```

- 默认标识：`agent = "antigravity"`，会话 ID 统一带前缀 `antigravity:<rootConversationId>`。
- 全局常驻偏好（`user-preferences.md`，`/api/mem/front/user`）在 `SessionStart` 以及压缩/撤销/偏好内容变更后按哈希注入一次；项目基本信息（`project_context`）由 core `RecallState.front_project_hashes` 统一按会话去重，三端（Hermes / DSH / Antigravity）均不再每轮重复注入。
- 抽取提示词与 `evt_add` 工具描述共享 `lib/text.mjs` 中的同一个 `QA_RULE` 常量，逐字一致。
- 任何召回 / 写入 / 抽取 / 钩子异常都只写本地日志（`<stateDir>/eventmem.log`），绝不向宿主抛异常，也不编造机械兜底事件。

---

## 一、四个问题（`docs/ADAPTER-BRIEF.md` §2）

1. **进程模型与并发**
   - **MCP stdio server**（`mcp_config.json`）：常驻子进程，跨多个会话与子代理复用。每次 `tools/call` 通过 `params._meta["antigravity.google/root_conversation_id"]` 传入顶层会话 ID（子代理调用也会携带根会话 ID）。
   - **Lifecycle hooks**（`hooks.json`，`type: "command"`）：短生命周期同步子进程（`SessionStart` / `PreInvocation` / `PostToolUse` / `Stop`），通过 stdin JSON 接收 `conversationId`、`rootConversationId`（App v2.38+ / CLI v1.5.22+，缺省回退 `conversationId`）、`transcriptPath`、`invocationNum`、`initialNumSteps`、`toolCall`、`result`、`error`、`terminationReason`、`continuationActive`、`fullyIdle`。
   - **跨进程状态隔离**：由于 MCP server 与 hook 子进程并存、且多会话可并发运行，所有可变状态（`wrote`、`resetPrefetch`、`pendingReminder`、`lastInitialNumSteps`、`lastCompactionStep`、`lastCompactionCount`、`lastExtractedStep`、`project`、`projectLoaded`、`projectDirty`）均按 `sha256(sessionId)` 原子落盘到 `<stateDir>/sessions/*.json`，不使用进程级“当前会话”全局变量。

2. **回合边界（结束 / 压缩 / 清空 / 撤销）**
   - **新会话 / `/clear` / `/new` / `/fork`**：触发 `SessionStart`（并生成新 `conversationId`），置 `resetPrefetch: true, wrote: false`，不注入任何文本。
   - **压缩（`/compact` 或自动压缩）与撤销（`/rewind`）**：`hooks.json` 没有独立的 `PreCompact` / `Rewind` 事件，因此在每次 `PreInvocation (invocationNum === 0)` 检查两个可靠信号：
     - `initialNumSteps < state.lastInitialNumSteps`（或 `transcript.jsonl` 最大 `step_index` 变小）→ 视为 `/rewind` → 置 `resetPrefetch = true`；
     - `transcript.jsonl` 中 `type` 匹配 `/compact|checkpoint|summary/i` 的条目数量或最大 `step_index` 增加 → 视为压缩 → 置 `resetPrefetch = true`。
   - **每回合一次只读 prefetch**：仅在顶层会话的 `PreInvocation` 且 `invocationNum === 0` 时调用 `POST /api/mem/recall`；把返回的 `[project_context, block, hint]` 非空段用 `\n\n` 拼装（`block` 原样保留、`hint` 拼在后面），按严格 `PreInvocationHookResult` schema 返回 `{"injectSteps":[{"systemMessage":{"systemMessage":"..."}}]}`。成功后才清 `resetPrefetch = false`；失败静默返回 `{}`。
   - **回合结束（`Stop`）**：仅在顶层会话、`terminationReason === "NO_TOOL_CALL"`、`!continuationActive`、`fullyIdle !== false`、`!state.wrote`、且当前轮非寒暄/未抽取过时触发。默认 detached 启动 `scripts/extract-worker.mjs` 异步抽取 0–3 条事件，不阻塞界面。

3. **辅助模型（低成本小模型）**
   - Antigravity 的 `hooks.json` 是外部命令，没有进程内 LLM SDK。`lib/extract.mjs` 支持三条路由（统一 `temperature: 0`、`≤500 tokens`、`60s` 超时）：
     1. **OpenAI 兼容 HTTP**：设置 `EVENTMEM_ANTIGRAVITY_AUX_BASE_URL`（或 `auxProtocol: "openai"`）。
     2. **Gemini REST API**：设置 `GEMINI_API_KEY`（或 `auxProtocol: "gemini"`）。
     3. **宿主 CLI（默认）**：调用已登录的 `agy -p --model gemini-4-hydrogen-low --effort low --no-server --disable-slash-commands --output-format json --print-timeout <sec>s`，并注入 `EVENTMEM_ANTIGRAVITY_INTERNAL=1` 使子进程内的 eventmem hooks 立即短路返回 `{}`，防止递归。
   - 任何路由不可用、超时、空输出或 JSON 解析失败，都只写一条 `[warn]` 到 `eventmem.log`，**绝不写任何「用户问了…我答了…」的机械兜底事件**。

4. **工具注册与工具结果回调**
   - 通过 `mcp_config.json` 启动纯 Node ESM MCP stdio server（`scripts/mcp-server.mjs`），注册 8 个工具：`evt_add`、`mem_recall`、`expand`、`mem_neighbors`、`proj_add`、`proj_list`、`evt_forget`、`front_update`。每个工具在 `tools/list` 标记 `_meta["antigravity/alwaysLoad"] = true`，并在 `mcp_config.json` 设置 `tools.<name>.eager = true`。
   - `PostToolUse` 匹配 `write_file|edit_file|run_command`（排除 `error` 非空、排除 eventmem 自身工具、排除本回合已写事件、`run_command` 需命中变更命令正则）：
     - 若宿主传入字符串 `payload.result`（App v2.38+ / CLI v1.5.22+），通过 `overwriteResult` 直接把提醒追加在工具结果末尾；
     - 若宿主未传 `payload.result`（老版本），绝不发 `overwriteResult`（以免清空输出），改为记 `pendingReminder = true`，在紧随其后的 `PreInvocation (invocationNum > 0)` 注入一次并清除标记。

---

## 二、连接 Mint daemon

- **运行在 Mint 本机**：直接访问 `http://127.0.0.1:9123`（默认）。
- **运行在 Windows 本机**：先起 SSH 隧道，再让 adapter 访问本机回环 `http://127.0.0.1:9123`：
  ```powershell
  ssh -N -L 9123:127.0.0.1:9123 mint
  ```
- **禁止**把 daemon 绑到 `0.0.0.0`；adapter 的 `lib/net.mjs` 会主动拒绝任何非回环 URL。
- 健康检查：`curl -s http://127.0.0.1:9123/api/health`（以返回 `status: "ok"`、`service: "eventmem-daemon"`、`api: 1` 及当前 `schema` 为准，例如 `schema: 16`）。

---

## 三、安装与验证

要求：Node.js ≥ 20（零 npm 依赖）。

```bash
# 1. 校验插件清单、MCP 与 hooks
agy plugin validate --strict ./adapters/antigravity

# 2. 从本地目录安装（或软链到 ~/.gemini/config/plugins/eventmem）
agy plugin install ./adapters/antigravity
```

也可仅在单个工作区启用：放到 `<workspace>/.agents/plugins/eventmem/`。

---

## 四、配置项

优先级：显式参数 > 环境变量 > `<stateDir>/config.json`（或 `EVENTMEM_ANTIGRAVITY_CONFIG`）> 默认值。

| 环境变量 | config.json 键 | 默认值 | 说明 |
|---|---|---|---|
| `EVENTMEM_ANTIGRAVITY_BASE_URL` / `EVENTMEM_DAEMON_URL` | `baseUrl` | `http://127.0.0.1:9123` | 仅允许回环地址 |
| `EVENTMEM_ANTIGRAVITY_TOKEN` / `EVENTMEM_DAEMON_TOKEN` | `token` | `""` | 可选 Bearer token |
| `EVENTMEM_ANTIGRAVITY_TOKEN_FILE` / `EVENTMEM_DAEMON_TOKEN_FILE` | `tokenFile` | `""` | 可选 token 文件路径 |
| `EVENTMEM_ANTIGRAVITY_EXPECT_DB_ID` | `expectDbId` | `""` | 可选，校验 `/api/health.db_id` |
| `EVENTMEM_ANTIGRAVITY_AGENT` | `agent` | `antigravity` | 写入事件时的 `agent` 标记与会话前缀 |
| `EVENTMEM_ANTIGRAVITY_LANG` | `lang` | `zh` | 工具文案与抽取提示词语言（`zh` / `en`） |
| `EVENTMEM_ANTIGRAVITY_STATE_DIR` / `PLUGIN_DATA` | `stateDir` | `~/.gemini/antigravity/plugin_data/eventmem` | 跨进程会话态与日志目录 |
| `EVENTMEM_ANTIGRAVITY_LOG_FILE` | `logFile` | `<stateDir>/eventmem.log` | 本地告警/调试日志 |
| `EVENTMEM_ANTIGRAVITY_TIMEOUT_MS` | `timeoutMs` | `8000` | 普通数据面请求超时（ms） |
| `EVENTMEM_ANTIGRAVITY_RECALL_TIMEOUT_MS` | `recallTimeoutMs` | `4000` | `prefetch` / `mem_recall` 超时（ms） |
| `EVENTMEM_ANTIGRAVITY_BUDGET_TOKENS` | `budgetTokens` | `null` | 可选（100–4000），仅可降低 daemon 上限 |
| `EVENTMEM_ANTIGRAVITY_MAX_EVENTS` | `maxEventsPerCall` | `3` | `evt_add` 与回合末抽取单次上限 |
| `EVENTMEM_ANTIGRAVITY_PREFETCH` | `prefetch` | `true` | 是否启用 `PreInvocation` 只读召回 |
| `EVENTMEM_ANTIGRAVITY_EXTRACT` | `extract` | `true` | 是否启用 `Stop` 回合末抽取 |
| `EVENTMEM_ANTIGRAVITY_REMINDER` | `reminder` | `true` | 是否启用 `PostToolUse` 写后提醒 |
| `EVENTMEM_ANTIGRAVITY_EXTRACT_SYNC` | `extractSync` | `false` | 调试/测试用：同步执行回合末抽取 |
| `EVENTMEM_ANTIGRAVITY_AUX_PROTOCOL` | `auxProtocol` | `auto` | `auto` / `agy` / `openai` / `gemini` |
| `EVENTMEM_ANTIGRAVITY_AUX_BASE_URL` | `auxBaseUrl` | `""` | OpenAI 兼容端点 |
| `EVENTMEM_ANTIGRAVITY_AUX_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` | `auxApiKey` | `""` | HTTP 辅助模型密钥 |
| `EVENTMEM_ANTIGRAVITY_AUX_MODEL` | `auxModel` | `gemini-4-hydrogen-low` | 辅助模型名 |
| `EVENTMEM_ANTIGRAVITY_AUX_MAX_TOKENS` | `auxMaxTokens` | `500` | 辅助模型输出上限 |
| `EVENTMEM_ANTIGRAVITY_AUX_TIMEOUT_MS` | `auxTimeoutMs` | `60000` | 辅助模型超时（ms） |
| `EVENTMEM_ANTIGRAVITY_AGY_BIN` | `agyBin` | `agy` | 宿主 CLI 可执行文件 |

---

## 五、Daemon 记忆后台面板（MCP App，1:1 DSH/Hermes 控制台）

本插件直接复用 **DSH / Hermes 同一套 React 18 记忆后台**（`adapters/dsh/client.js`，含 **档案 / 星图 / 梦境 / 设置** 四个空间、网格背景、弹簧滑动 pill、FlipDigits 与 3D 星图），通过 SEP-1865 MCP App 资源 `ui://eventmem/console.html`（工具名 `open_console`）内联加载（已内置精简版 React 18 UMD，零外部 CDN 依赖）。所有 `/api/*` 请求经由仅对面板可见的 `daemon_api`（`visibility: ["app"]`）白名单代理转发（最多 4 并发），`setup` / `setup/test` / `setup/save` 由适配器本地响应。

- **打开入口**：
  - **左侧栏 → Plugins → 记忆后台**（`global` 入口，全宽页面打开）；
  - **侧栏 `+` 菜单 / 对话中调用 `open_console`**（`aux_pane` 入口，隐藏悬浮输入框以便底部操作）。
- **关于侧边栏位置**：Antigravity App 的左侧主导航按钮顺序（`New Conversation` / `Automations` / `Plugins`）由宿主本身硬编码控制，插件**无法**在 `Plugins` 上方插入自定义顶级按钮；官方支持的全局面板入口即通过 `com.google.antigravity/ui.entrypoints` 的 `global` 类型挂载在左侧栏 **Plugins** 下。
- **断链降级**：daemon 不可达时由控制台内建的离线状态与连接诊断页承接（不会空白报错）。

---

## 六、测试与源码同步

运行最小单元 + 集成测试（零依赖，Node 20+）：

```bash
node tests/test_antigravity_adapter.mjs
```

仓库约定：Windows `D:\eventmem` 是唯一源码与 Git 工作副本，Mint `~/eventmem` 为运行副本。改动完成后请同步回 `D:\eventmem` 并在 Windows 提交。
