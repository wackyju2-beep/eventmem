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

## 桌面应用左侧的「记忆后台」

在运行桌面应用的机器上注册本地插件。桌面端和执行环境在同一台机器时，在仓库根目录运行 `node adapters/codex/desktop.mjs`。

如果 Windows 运行桌面应用、Mint 运行 Codex 和 daemon，先在 Mint 完成上述安装。Windows 需有 Node.js 22+ 和可以免交互登录的 SSH 别名 `mint`，远端 Node 路径是 `~/.local/bin/node`。打开桌面端，在 Windows 仓库根目录用 PowerShell 执行

```powershell
$codex = (Get-Process -Name codex | Select-Object -First 1).Path
node adapters/codex/desktop.mjs --ssh mint --codex "$codex"
Start-Process 'codex://plugins/eventmem@eventmem-local/app/open_console?path=%2F'
```

1. 从左侧 **更多 → 记忆后台** 打开。若第一次只显示插件详情，等服务器完成发现后再从「更多」打开。
2. 选择 **更多 → 自定义边栏**，勾选 **记忆后台**，点 **完成**。此后可以直接点击左侧的「记忆后台」。固定状态由桌面应用管理。
3. 将鼠标移到顶部 **EVENTMEM**，展开 **档案、星图、梦境、设置**。点状态灯可查看服务信息、重启或停止服务。首次使用会显示引导，之后可从设置重新打开。
4. 从会话调用 `open_console` 也可在支持 MCP Apps 的宿主中打开控制台。终端没有侧边栏。

插件 `eventmem@eventmem-local` 通过 Codex 自带的本地市场安装。只在桌面机注册 `eventmem_console`，以 stdio 或 SSH 启动 `mcp.mjs --sidebar`，只公开控制台和应用内部接口。Windows 无需部署第二套 hooks、daemon 或转发端口。控制台连接配置、引导和界面偏好保存在执行机的 `~/.codex/eventmem/`，经 SSH 时即 Mint。更新桌面注册可重复执行原安装命令。卸载时将该命令的 `--ssh mint` 换为 `--uninstall`，同机安装直接追加 `--uninstall`。

## 服务和会话

- 输入「查看 eventmem 服务状态」「启动记忆服务」「把这个会话切到已有项目 eventmem」「解除本会话的项目绑定」。
- 服务已停止时可在 Mint 执行 `node adapters/codex/manage.mjs start`。将 `start` 换为 `health`、`status`、`stop` 或 `restart`。后两项会影响共用服务的所有宿主。命令行控制对象限定为 Linux 当前用户的 `eventmem-worker.service`，仅在默认回环地址启用。已在线时校对服务主 PID。独立的 `eventmem-mcp.service` 无需改动。
- 执行机卸载用 `node adapters/codex/install.mjs --uninstall`。保留设置、会话状态、日志及 Codex 自行维护的信任记录。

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
| `open_console`、`daemon_control` | 打开应用内控制台、探活与管理服务。MCP 停止和重启要求 confirm=true |

在本机 0.180.0 实测，MCP 连接可复用。每次调用读取 `_meta["x-codex-turn-metadata"]` 及 `sessionId`、`threadId`，与 hook 的 `session_id`、`turn_id` 对齐。事件使用 `agent=codex` 和 `codex:<session_id>`，项目粘性保存在 daemon。子线程不改主线程项目或常驻原文。没有宿主会话标识时拒绝会话相关操作。

Codex 的 [hooks](https://learn.chatgpt.com/docs/hooks) 和 [插件](https://developers.openai.com/plugins/build/plugins) 支持本地扩展。桌面插件通过 [global 和 thread 入口](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#global-entrypoint) 挂载 `ui://eventmem/console.html`。复用 Antigravity 打包的 DSH/Hermes React 18 控制台，`daemon_api` 只允许界面访问白名单内的路由。HTTP 工具处理、双语文案、脱敏、变更识别与抽取解析复用仓库内 `adapters/antigravity/lib` 的模块，安装时一并复制。

运行 `node --test tests/test_codex_adapter.mjs`。测试使用 Python 3.11+ 启动隔离的真实 daemon，独立端口和临时数据目录。Windows 默认用 `py -3.12`，也可设置 `PYTHON` 指向解释器。
