# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) · **简体中文**

*纯本地、零月费的 AI Agent 长期记忆层：向量 RAG + 分层 Dreaming。*

一个面向 AI Agent 的本地持久化记忆层。它把决策、尝试、结果、变更与教训记录为结构化事件，通过 **Dreaming** 提炼为带版本号、可追溯证据的 Markdown 笔记，并可选地通过判别模型维护事件之间的有向逻辑关系。

> **v0.7.2 默认策略变更：判边模型现已默认关闭（`edges.schedule: off`）。**
> 在 BEAM-100K（400 题）与 BEAM-1M/1 实测中，我们对比了开启与关闭判边模型的差异：在单次召回 QA 上两者差值稳定在 **`±0.01` 以内**，而大库判边耗时却以小时计。我也暂时没想明白该怎么进一步改进判边，因此 **v0.7.2 选择默认关闭判边模型、回退到纯本地向量 RAG + Dreaming 模式**，以简化项目并免除 GPU 门槛。
> **如果你需要原来「鉴别事实随时间改变」和星图连边的功能**：随时可以在 **设置 → 模型与后端 / 调度与策略** 中重新开启（老用户 `settings.yaml` 里已显式设置的 `edges.schedule` 不会被覆盖）。

> **诚恳求助：** 我个人的 API 额度已经测干了，实在没钱继续跑更多评测，目前也还有很多问题没搞明白。精简后的实测数据与待解问题已整理在 [`docs/benchmarks.md`](docs/benchmarks.md)。无论你是愿意帮忙做**更多实测（不同模型 / 更大规模）**，还是提出**修改建议与 PR**，都非常需要大家的帮助！

![星图：按日期或项目聚焦的螺旋星系视图，含类型与关系筛选](docs/img/graph-view.png)

*截图展示的是在隔离临时 SQLite 库（合成事件）上运行的 DSH 控制台，不含个人数据或评测结果。*

## 为什么用 eventmem？

- **零月费、纯本地向量 RAG。** 把结构化事件（`决定 / 尝试 / 结果 / 变更 / 教训`）存在本地 SQLite（schema v17），默认纯向量排序（`Qwen3-Embedding-0.6B` int8 ONNX，无编码器时自动回退 FTS5）。无需云端订阅，也不引入重型 CPU Reranker。
- **真正拉开差距的分层 Dreaming。** 可选的 **Dreaming** 用独立 LLM 读取增量游标（或运行窗口化的 **Deep Dreaming**），产出带证据链的 `user-preferences.md` 与项目级 `summary.md` / `context.md`。支持全文 `EDIT_DOC`、严格预算控制、Diff 审核/回滚及定时/即时范围触发，不覆盖手动编辑。
- **三档召回预设开箱即用。** 直接在 **`Eco · 省流`**（默认：`700` tok / `min_score 0.60`）、**`Normal · 标准`**、**`Effort · 全力`** 和 **`自定义`** 间切换，参数不再藏在深层页面里。
- **可选的演化与溯源层。** 手动开启判边模型后，可维护 `改变 / 否定 / 重复 / 因为 / 细化` 有向关系并在星图浏览。v0.7.2 起新增置信度门控（`<0.70` 忽略、`0.70–0.85` 线性软降权、`>=0.85` 满额降权）以及高置信度 `因为 / 细化` 的 Tier-1 上下文扩展与块内锚点。
- **一套记忆，多端共享。** Hermes、DSH、Antigravity、Codex 与通用 MCP 客户端可通过本机回环 HTTP 或 SSH 隧道共享同一份本地 SQLite 数据库。

## 控制台：四个工作空间

从 DSH 侧边栏、Hermes 桌面端状态栏或 Codex 桌面端侧边栏打开 **记忆后台**；Antigravity 内置同款工作空间的 MCP App 控制台。内置 **8 步图文引导弹窗**（可在 **设置 → 指南** 随时重开）以及**独立的面板语言 / 提示词语言切换**（中/英）。外观支持跟随宿主，或锁定浅色（Paper）/ 深色（Obsidian）。

### 档案
原地浏览与编辑常驻偏好，点开项目即可修改简介与上下文，或一键跳进星图。**会话活动**展示事件计数与时间（不存原文），**记忆脉搏**汇总原子数、边数、已判边对数与类型分布。保存前校验原文，避免并发编辑被静默覆盖。

![档案页面：常驻偏好、项目档案与记忆脉搏](docs/img/archive.png)

### 星图
从**日历**与**项目**卡片叠进入径向/螺旋星系。支持流畅 FLIP 过渡、悬停准星与**右侧并排对比面板**。搜索打开排序**列表**，支持在每条记忆上方显示可选的 `user_cue` 提问摘要；精确 ID 与范围（`#56`、`30-42`）可离线检索。选中原子或边即可编辑、批量改类型/项目，或事务性删除（级联清理 Dreaming 衍生笔记与证据）。

### 梦境
- **增量与定时 Dreaming**：基于单调游标 `dream_change_log` 按变更阈值、空闲时间或日历计划触发。只读工具支持跨 scope 参考（标注 `outside_scope` / `reference_only`），写入与 `evidence` 严格限当前 scope。
- **Deep Dreaming**：窗口发现、交叉验证、提案审核、批注修订、批量确认/拒绝/应用/回滚，以及取消/续跑。
- **全文 `EDIT_DOC` + Diff 审核 + 错误恢复**：严格预算约束、可视化 Diff 审核、可恢复工具报错与 JSON/摘要自动重试。
- **多协议 LLM 配置**：支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages，多提供方复用、按次 `reasoning_effort`。

![梦境工作空间：待审核队列、批量操作与运行历史](docs/img/dreaming.png)

### 设置
五个子页签收拢全部配置与运维：
- **模型与后端**：统一的 **Embedding / 判边 / 梦境** 三页签。独立安装本地 Embedding 模型、管理多提供方 Dreaming 端点，并可选装本地 GGUF 判别模型与拖拽回退链。
- **调度与策略**：`Eco / Normal / Effort / 自定义` **召回预设** 与同款设计语言的 **判边候选预设**、自动运行模式（v0.7.2 默认 `off`，可选 `immediate / interval / daily / weekly`）、服务连接与记忆预算。
- **维护与重建**：历史**重校准**（须预览令牌）、历史**补跑**、重算全部向量、清空连边并立即重跑。
- **通用与外观**：独立切换**面板语言**与**提示词语言**，选择跟随宿主 / 浅色（Paper）/ 深色（Obsidian）。
- **实时日志**：流式 daemon 日志，支持搜索、级别筛选与自动跟随。

![设置页面：调度策略、后端链路、梦境模型与记忆预算](docs/img/settings.png)

## 快速开始

| 能力 | 要求 |
| --- | --- |
| 事件存储与 FTS5 字面检索 | Python 3.11+、支持 FTS5（`trigram`）的 SQLite、宿主适配器。无需 GPU 或判别模型。 |
| 语义召回与星图文本搜索 | 可选本地 ONNX 向量模型（如 Qwen3-Embedding-0.6B `model_int8.onnx`）或 OpenAI 兼容 `/v1/embeddings`。无编码器自动回退 FTS5。 |
| 回合末自动抽取 | 宿主中可用的辅助模型（本地或远端）。 |
| Dreaming（增量与深度） | 可选独立 LLM 端点（`openai-chat`、`openai-responses` 或 `anthropic`），见 [`examples/dreaming.yaml`](examples/dreaming.yaml)。 |
| 自动判边 *（可选，默认关闭）* | 运行中的 daemon + 已配置判边后端 + 在设置中开启 `edges.schedule`。 |
| 跨机共享 | 每个数据库运行一个 daemon，通过 SSH 隧道访问。 |

### Linux + Hermes

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

合并进 `${HERMES_HOME:-$HOME/.hermes}/config.yaml`：

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

重启 Hermes 进程、开新会话，并在桌面端执行 **Cmd/Ctrl+K → Reload desktop plugins**。健康检查：`curl -fsS http://127.0.0.1:9123/api/health`。

> **Hermes Catalog 版**：[`adapters/hermes-catalog/eventmem/`](adapters/hermes-catalog/eventmem/README.md) 是纯 provider 构建，不含 daemon、worker、图谱与控制台。

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

在 DSH 中点击 **插件 → 添加插件** 选择 `D:\eventmemdapters\dsh`。已兼容 DSH 0.4+ 及冷启动容错。详见 [DSH 适配指南](adapters/dsh/README.md)。

### Antigravity

需要 Node.js ≥ 20，**零 npm 依赖**，含 8 个 MCP 工具、生命周期 hooks 与内置 MCP App 控制台：

```bash
agy plugin validate --strict ./adapters/antigravity
agy plugin install ./adapters/antigravity
```

详见 [Antigravity 适配指南](adapters/antigravity/README.md)。

### Codex

确保 daemon 运行后执行 `node adapters/codex/install.mjs`，并在 `/hooks` 中信任相关 hooks。桌面端执行 `node adapters/codex/desktop.mjs`（远端加 `--ssh mint`），在 **More → Customize sidebar** 固定 **记忆后台**。详见 [Codex 适配指南](adapters/codex/README.md)。

### 通用 MCP 客户端

[`adapters/mcp/`](adapters/mcp/README.md) 是轻量 stdio / Streamable HTTP 代理，支持物理 `--read-only` 模式、Bearer 鉴权及单用户 OAuth 2.0（PKCE、refresh 轮换、scrypt 密码哈希）。

### 通过 SSH 跨机共享

在数据库所在机器运行一个 daemon。DSH 中进入 **设置 → 调度与策略 → 服务连接 → 远程记忆** 配置，或手动转发端口：

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

自管隧道时设置 `EVENTMEM_NO_LOCAL_LAUNCH=1`，避免客户端额外拉起本地 daemon。

## 架构与召回流程

1. **记录**：Agent 通过 `evt_add` 显式写入（支持 `user_cue`、`project`、`links`、`artifact`），或由回合末辅助模型抽取 0–3 条事件。向量拼接文本现已跟随提示词语言（英文 `Q: ... | ...`，中文 `问：…｜…`）。
2. **召回（默认路径）**：纯向量排序（`rrf_vec_weight: 1.0`、`rrf_fts_weight: 0.0`），提供 **`Eco`（默认 `700` tok / `min_score 0.60`）/ `Normal` / `Effort` / `自定义`** 预设与时间序渲染；无编码器自动回退 FTS5。
3. **Dreaming**：增量与深度 Dreaming 读取 `dream_change_log`，以崩溃安全事务更新托管 Markdown（`user-preferences.md`、`summary.md`、`context.md`）。
4. **判边 *（可选，默认关闭）***：开启（`edges.schedule` ≠ `off`）后，worker 探测判边链路并判断 `改变 / 否定 / 重复 / 因为 / 细化`。v0.7.2 对 `<0.70` 弱边静默忽略，`0.70–0.85` 线性软降权，`>=0.85` 满额降权；高置信 `因为 / 细化` 边参与 Tier-1 扩展与块内锚点。

### 安全边界

- SQLite 与 WAL 必须放在本地磁盘，**每个数据库仅运行一个 daemon**。
- 默认仅绑定回环地址；非回环绑定强制要求 `--token` 或 `--token-file`，校验 `Host` 与 `Origin`。
- 配置文件以 `0o600` 写入；Dreaming 密钥绑定 origin、禁止引用 `EVENTMEM_*` 环境变量、跨域重定向剥离鉴权头。
- 本地 ONNX 编码全程离线。若显式配置 HTTP embedding 服务（`embedding.backend: openai`），服务端会收到事件文本（含类型、项目名、可选用户问题摘要）、查询文本，以及活跃项目名称与 `summary.md`。活跃项目的 `context.md` 对 HTTP 编码器默认保持本地（仅做本地词法匹配），仅在显式开启 `embedding.send_project_context: true` 时才会发送。

## 实测数据（附录）

BEAM-100K（400 题）、`Dreaming × 判边` 2×2 消融、BEAM-1M/1（944 事件）的完整实测结果、待解问题，以及为何 v0.7.2 默认关闭判边，均记录在 **[`docs/benchmarks.md`](docs/benchmarks.md)**（早期离线 LoCoMo 检索表见 [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md)）。

## 文档导航

| 主题 | 指南 |
| --- | --- |
| 实测数据与待解问题 | [实测附录](docs/benchmarks.md) · [LoCoMo](benchmarks/locomo/README.md) · [冒烟测试](benchmarks/README.md) |
| 核心、宿主与数据流 | [架构](docs/architecture.md) |
| 星图交互 | [记忆图谱](docs/graph-atlas.md) |
| 关系、证据与阈值 | [关系说明](docs/relations.md) · [重校准安全](docs/recalibration-safety.md) |
| 决策协议与后端包 | [后端](docs/backends.md) · [示例包](examples/backends/) |
| 配置层与 Dreaming | [设置](docs/settings.md) · [`examples/dreaming.yaml`](examples/dreaming.yaml) |
| HTTP 数据面与鉴权 | [API](docs/api.md) |
| 宿主适配器 | [DSH](adapters/dsh/README.md) · [Antigravity](adapters/antigravity/README.md) · [Codex](adapters/codex/README.md) · [MCP](adapters/mcp/README.md) · [Hermes Catalog](adapters/hermes-catalog/eventmem/README.md) |
| 更新日志 | [CHANGELOG](CHANGELOG.md) |

## 局限与许可

- 面向持续演化的事实与项目历史；纯静态文档库直接用普通 RAG 更简单。
- 自动抽取、Dreaming 与可选判边均可能出错，升级前请备份 `events.db` 与 `front/`。
- 基于 [MIT License](LICENSE) 开源；不包含第三方模型权重。
