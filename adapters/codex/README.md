# eventmem for Codex

适用 Mint 上的 Codex CLI 0.180.0 和连接该本地执行环境的桌面会话。需要 Node.js 22+、已登录的 Codex 和已有的 eventmem daemon。无需安装 npm 包。适配器通过回环 HTTP 访问同一个 daemon，不读取数据库，不另起 worker。

## 安装与入口

在仓库根目录执行

```sh
node adapters/codex/install.mjs
codex mcp get eventmem
node adapters/codex/manage.mjs status
```

在 Codex 的 `/hooks` 审阅并信任本适配器的六条命令，然后新建对话。若桌面端仍显示旧工具，重启客户端。安装脚本用 `codex mcp add` 注册 stdio 服务，合并 `$CODEX_HOME/hooks.json`，安装 `skills/eventmem`，并把运行文件复制到 `eventmem/runtime`。默认 `CODEX_HOME=~/.codex`。重复执行可更新快照。代码变更后需重新审阅相应命令。安装器不改用户的工具审批策略。

- 输入 **$eventmem 打开记忆后台**，或从技能列表选择 **记忆后台**。也可以直接打开 [默认控制台](http://127.0.0.1:9123/)。
- 输入「查看 eventmem 服务状态」「启动记忆服务」「把这个会话切到已有项目 eventmem」「解除本会话的项目绑定」。
- 命令行可用 `node adapters/codex/manage.mjs open`。将 `open` 换为 `health`、`status`、`start`、`stop` 或 `restart`。后两项会影响共用服务的所有宿主。控制对象限定为 Linux 当前用户的 `eventmem-worker.service`，仅在默认回环地址启用。已在线时校对服务主 PID。独立的 `eventmem-mcp.service` 无需改动。
- 卸载用 `node adapters/codex/install.mjs --uninstall`。保留设置、会话状态、日志及 Codex 自行维护的信任记录。

桌面端使用带图标的技能入口和 `open_console` 返回的链接。请求打开时调用系统浏览器，显示 daemon 原版的档案、星图、Dreaming 和设置。链接中不携带凭据。在远程机器上运行 Codex 时，浏览器也在执行端启动。如要在客户端浏览，先在客户端做 SSH 端口转发，例如 `ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9123:127.0.0.1:9123 mint`。不要将 daemon 暴露到公网。

## 配置和数据流

可选文件 `~/.codex/eventmem/config.json`。建议用这个文件让 MCP 和短生命周期 hooks 读取相同配置，修改后重启 Codex。下例为常用设置。

```json
{
  "baseUrl": "http://127.0.0.1:9123",
  "lang": "zh",
  "prefetch": true,
  "reminder": true,
  "extract": true,
  "auxModel": "gpt-6-luna",
  "manageLocal": true
}
```

- 支持 `tokenFile`、`expectDbId`、`timeoutMs`、`recallTimeoutMs`、`budgetTokens`。不指定预算时遵循 daemon 配置。跨机转发请设 `manageLocal: false`。HTTP 客户端拒绝非回环目标、重定向、错误的服务身份或 API 版本，写请求不重试。
- `SessionStart` 注入全局偏好。`UserPromptSubmit` 对每个主线程回合预取一次，按哈希刷新变化的偏好，然后依次注入 daemon 返回的 `project_context`、原样 `block`、`hint`。候选项目不会自动成为绑定项目。压缩、恢复和新会话重置召回去重。Codex 没有单独的撤销事件，有 transcript 时通过文件缩短或尾部的 `thread_rolled_back` 判断。无此信号可用 `mem_recall(reset=true)` 强制刷新。离线时 hook 返回空结果。
- `PostToolUse` 在成功修改文件或执行变更命令后提醒记事，每轮最多一次。`Interrupt` 取消补记。`Stop` 在主线程未写事件时后台抽取 0–3 条。已写过一部分、重复结束、旧回合、寒暄和失败的抽取都不会产生兜底事件。
- **模型用量与隐私**。默认补记会用当前 Codex 登录额外调用一次低推理强度的 `gpt-6-luna`，消耗该账户额度。独立的 `codex exec` 使用临时目录、只读沙箱，关闭 hooks、插件、shell、搜索和子代理，忽略用户配置。使用自定义供应商时可改用 `auxBaseUrl`（HTTPS 或本机回环的 OpenAI 兼容 API 根路径，如 `http://127.0.0.1:1234/v1`）、`auxModel` 和可选 `auxApiKey`。HTTP 模式温度为 0、最多 500 tokens。两种模式的 `auxTimeoutMs` 默认 60000。把 `extract` 设为 false 可关闭补记，保留主动工具和召回。
- 辅助模型接收经过常见密钥脱敏的本轮问题、末条回答和可选候选项目简介，不接收完整聊天记录。脱敏无法覆盖所有秘密。会话文件按 ID 哈希存放在 `eventmem/sessions`，仅在等待补记时暂存问题摘要，写入事件、结束或中断时清除。新会话启动时清理超过一天未更新的状态。失败记录见 `eventmem/eventmem.log`。

## 工具和实现

| 工具 | 作用 |
| --- | --- |
| `evt_add` | 每批 0–3 条，支持 user_cue、artifact、path、extra_projects、links。批内 index 从 1 起，只指向更早事件。部分失败检查 written 或 edge_errors |
| `mem_recall`、`expand`、`mem_neighbors` | 时间与预算过滤、事件原文和来源、图谱关系展开 |
| `proj_add`、`proj_list`、`proj_switch` | 新建并绑定、列表、读取或切换已有活跃项目。传 null 或 unfiled 清空。省略事件项目会继承当前项目 |
| `evt_forget` | 仅按明确请求永久遗忘指定事件 |
| `front_update` | 读取和 CAS 替换 user-preferences、project-summary、project-context，冲突返回 current，不自动覆盖 |
| `open_console`、`daemon_control` | 返回控制台链接或启动浏览器、探活与管理服务。MCP 停止和重启要求 confirm=true |

在本机 0.180.0 实测，MCP 连接可复用。每次调用读取 `_meta["x-codex-turn-metadata"]` 及 `sessionId`、`threadId`，与 hook 的 `session_id`、`turn_id` 对齐。事件使用 `agent=codex` 和 `codex:<session_id>`，项目粘性保存在 daemon。子线程不改主线程项目或常驻原文。没有宿主会话标识时拒绝会话相关操作。

Codex 的 [hooks](https://learn.chatgpt.com/docs/hooks) 和 [插件](https://developers.openai.com/plugins/build/plugins) 支持本地扩展。这里直接注册用户级 MCP、命令 hooks 和技能，无需市场或实验性的 MCP Apps 渲染。HTTP 工具处理、双语文案、脱敏、变更识别与抽取解析复用仓库内 `adapters/antigravity/lib` 的模块，安装时一并复制。

运行 `node --test tests/test_codex_adapter.mjs`。测试使用 Python 3.11+ 启动隔离的真实 daemon，独立端口和临时数据目录。Windows 默认用 `py -3.12`，也可设置 `PYTHON` 指向解释器。
