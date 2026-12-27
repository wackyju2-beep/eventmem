# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) · **简体中文**

*记住「变化」本身。*

给 AI Agent 用的本地持久记忆层。它把决定、尝试、结果、变更和教训记成结构化事件，将后来的修正与旧事件连边，并可选地通过 **Dreaming** 沉淀为带版本与证据谱系的受管 Markdown 笔记。

![星图中的螺旋星系、有向关系边，以及底部的类型和关系筛选栏](docs/img/graph-view.png)

*截图使用测试宿主加载 DSH 控制台（v0.7.0）的简体中文界面，连接隔离的临时 SQLite v17 合成演示库，不含个人数据，也不是性能实测。*

## 为什么用 eventmem？

**事实会变。** 与其返回两段互相矛盾的文本切片、让 Agent 自己猜哪个是最新的，不如把旧事件、新事件以及它们之间的关系一起存下来：

```text
[11-05] 决定  小主机用 256 GB SSD 做系统盘。
[11-06] 变更  系统盘换成 2 TB NVMe。→ 改变上面的决定
```

召回命中旧决定且库内存在该边时，会把 `[当前]` 末端提升到命中的原顺位，并对已失效的旧事件本身施加软降权，既保留演变前史，又不挤占召回预算。漏判和误判仍会影响可见内容，见[局限与取舍](#limitations)。

**事件可沉淀为持续演进的文档。** 可选的 **Dreaming** 使用独立配置的 LLM 读取单调变更游标（或运行分窗 **Deep Dreaming**），生成带来源事件 ID 的版本化认知条目，并以崩溃安全的原子事务同步到受管 Markdown（`user-preferences.md` 及项目 `summary.md` / `context.md`），遇到外部手动编辑冲突时绝不覆盖。

**跨宿主共享同一份记忆。** Hermes、DSH、Antigravity、Codex 和通用 MCP 客户端可以通过本机回环 HTTP 或 SSH 隧道共用同一个 SQLite 数据库；共享的是记录下的事件和关系，而不是聊天记录。

## 控制台：四个工作空间

从 DSH 侧栏或 Hermes 桌面版状态栏打开**记忆后台**；Antigravity 则内置同名 MCP App 交互式控制台。控制台提供可随时在设置里重开的 **8 步图文使用指南**弹窗（`记忆后台使用指南`）与可点击的顶栏运行状态读数。宿主控制台支持简体中文和英文。外观可跟随宿主深浅色，也可固定为**浅色**（Paper）或**暗黑**（Obsidian），不继承宿主强调色。

### 档案

按 Markdown 分区就地查看与编辑常驻用户偏好，或打开项目编辑一句话简介与项目基本信息；项目卡与事件类型卡可直接跳到星图。**会话活动**展示按事件聚合的计数与时间范围（非聊天记录或摘要），**记忆脉搏**展示原子总数、有效边数、已判对数及类型分布。保存偏好前会核对磁盘原文，避免覆盖并发修改。

![档案中的常驻偏好、项目档案与记忆脉搏](docs/img/archive.png)

### 星图

从「按日期探索」和「按项目探索」叠卡进入（见顶部主图），选择热力日历的某一天或某个项目，飞入对应的径向/螺旋星系。交互支持平滑的预览变形与切换（FLIP）、悬停十字准星（reticle）以及检查某个原子时悬停或固定另一颗原子的**右侧并排对比面板**。支持平移缩放、底栏按类型与关系筛选、按日期/项目/会话收窄范围。悬停时星点保持在指针下，点击固定第二颗星后，星图会向左移到两张卡片旁的空白区域。

搜索默认打开按召回优先级排列的**列表**，可切换到**星图**查看同一批结果，返回列表时保留阅读位置。有用户诉求摘要（`user_cue`）时，摘要显示在正文上方，可单独编辑。文本搜索沿用对话召回的排序、关联补充和失效处理，按条数展示，不占对话预算，也不参与会话去重。直接向量命中的分数为余弦相似度。无编码器时使用全文检索，也可按 `#56` 或 `30-42` 精确查询。

选中原子（事件）或关系边即可查看与编辑；**新建**会自动带入当前聚焦的日期和项目。多选原子可批量修改类型或项目。遗忘/删除原子需二次确认，并在同一事务中清理关联边，以及 Dreaming 派生的受管 Markdown、证据、版本与提案。

### 梦境

**梦境**是独立顶级空间，用于审核和维护沉淀出的长期认知：

- **增量整理（Incremental Dreaming）**：按单调变更游标触发（默认累计 30 条变化、空闲 60 分钟或最长等待 24 小时）。只读工具允许跨项目参考（明确标注 `outside_scope` / `reference_only`），但写入与 `evidence` 仍严格限定在当前作用域；可恢复的工具参数错误会作为工具结果返回给模型，而非直接中止整轮整理。
- **深度整理（Deep Dreaming）**：支持分窗发现、交叉核验、提案审阅、带批注修订、批量确认/驳回/应用/回滚、预算控制以及中断/恢复（Cancel / Resume）。
- **多协议独立 LLM**：支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages，支持多端点/多模型、`reasoning_effort`、可选 `extra_body`，默认 256K 上下文 / 32K 输出预算；常规与深度整理采用统一的模型选择（可为深度整理单独指定模型，也可清除以沿用常规模型），并兼容旧版单端点 `dreaming.llm` 配置。
- **安全边界**：受管 Markdown 写入走带乐观锁的写意图日志与启动恢复，外部手动修改不会被静默覆盖；关闭 Dreaming 或未配置模型时，普通读写与召回不受影响。

![梦境空间中的待审核队列、批量操作与整理记录](docs/img/dreaming.png)

### 设置

**设置**重组为五个子标签页，整合了运行配置、维护与实时日志：

- **模型与后端**：统一的**向量嵌入（Embedding）/ 判边（Decision）/ 梦境（Dreaming）**三页签配置。本地 Embedding 与本地 GGUF 判边模型可独立安装管理；判边链路采用纵向可拖拽节点列表（靠上优先）；梦境整理内嵌多端点模型管理器。
- **调度与策略**：队列与运行控制、服务连接、自动调度模式（`immediate` / `interval` / `daily` / `weekly` / `off`）、最近几轮运行，以及记忆预算——分别控制常驻偏好字符上限（`3,000`）、项目基本信息字符上限（`4,000`）和事件召回估算 token 预算（`600`）。（`skeleton_budget` 在旧版项目骨架移除后作为兼容字段保留。）调低预算不会截断磁盘原文，超限的偏好写入会被拒绝。
- **维护与重建**：集中提供历史**重校准**（基于已有概率预览影响，必须携带匹配的预览令牌才能执行，并尊重已留痕的人工断边）、历史**补算**（调用后端判定此前未判过的事件对）、向量重建与清空连边重跑。
- **外观**：切换跟随宿主、浅色（Paper）或暗黑（Obsidian）主题。
- **实时日志**：流式查看 daemon 日志，支持关键词搜索、级别筛选与跟随最新。

![设置页中的服务调度、后端链路、梦境模型配置与记忆预算](docs/img/settings.png)

## 快速开始

| 能力 | 依赖 |
| --- | --- |
| 存储事件与字面 FTS5 搜索 | Python 3.11+、支持 FTS5 与 `trigram` tokenizer 的 SQLite，以及宿主适配器。无需 GPU 或判边模型。 |
| 语义召回与星图文本搜索 | 可选向量运行时 + 放入[模型目录](docs/settings.md)的本地 ONNX 编码模型（如 Qwen3-Embedding-0.6B 的 `tokenizer.json` 与 `model_int8.onnx`），或 OpenAI 兼容 HTTP `/v1/embeddings` 端点。无编码器时自动回退 FTS5，星图编号搜索仍可用。 |
| 回合末自动抽取事件 | 宿主有可用的辅助模型（本地或远程均可）。 |
| 自动构建关系边 | 运行一个 daemon 并配置决策后端（支持纯 CPU 后端）。 |
| Dreaming（增量与深度整理） | 可选独立 LLM 端点（`openai-chat`、`openai-responses` 或 `anthropic`），参见 [`examples/dreaming.yaml`](examples/dreaming.yaml)。 |
| 跨机共享 | 每个数据库只跑一个 daemon，经 SSH 隧道访问。 |

### Linux + Hermes

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

合并到 `${HERMES_HOME:-$HOME/.hermes}/config.yaml`（保留已有启用插件）：

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

重启相关 Hermes 进程、开新会话，并在桌面版执行 **Cmd/Ctrl+K → Reload desktop plugins**。全新安装默认按需拉起 daemon，空闲 10 分钟后退出；传 `--autostart` 启用常驻自启，传 `--links-only` 仅创建软链。只有 `--no-autostart` 或 `--uninstall` 会移除已有自启。

手动启动示例：

```bash
em_home="${HERMES_HOME:-$HOME/.hermes}"
"$HOME/.hermes/hermes-agent/.venv/bin/python" adapters/hermes/run.py daemon \
  --hermes-home "$em_home" --db "$em_home/eventmem/events.db" --host 127.0.0.1 --port 9123
```

健康检查：`curl -fsS http://127.0.0.1:9123/api/health`。daemon 的 `/` 是精简运维页；使用完整四空间控制台请打开桌面版**记忆后台**。

> **Hermes 官方目录版：** [`adapters/hermes-catalog/eventmem/`](adapters/hermes-catalog/eventmem/README.md) 是面向 Hermes 插件目录的 **provider-only** 发行包，不含 daemon、worker、星图、控制台及本地 Dreaming 凭据通路（可选凭据仅经 Hermes profile secret scope 获取）。

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

安装器会创建虚拟环境、安装 core / PyYAML / 可选向量运行时、在 `127.0.0.1:9123` 启动 daemon 并自检。新安装默认按需运行（空闲 10 分钟退出）；`-Autostart` 开启登录常驻，`-NoPythonInstall` / `-NoVector` 跳过可选项，`-RequireToken` 开启 Bearer 鉴权。数据目录为 `%HERMES_HOME%\eventmem`（缺省 `%USERPROFILE%\.hermes\eventmem`）。

在 DSH 打开**插件 → 添加插件**并选择 `D:\eventmem\adapters\dsh`。如启用了 `-RequireToken`，请在**设置 → 调度与策略 → 服务连接**将 `tokenFile` 指向安装器输出的 `daemon.token`。详见 [DSH 适配器指南](adapters/dsh/README.md)。

### Antigravity

要求 Node.js ≥ 20，**零 npm 依赖**。提供 8 个 MCP 工具、生命周期 Hooks（预取、写后提醒、异步回合末抽取）及内置 MCP App 控制台：

```bash
agy plugin validate --strict ./adapters/antigravity
agy plugin install ./adapters/antigravity
```

详见 [Antigravity 适配器指南](adapters/antigravity/README.md)。

### Codex

在已有 daemon 的机器上运行 `node adapters/codex/install.mjs`。用 `/hooks` 审阅并信任六个 hook。在桌面端运行 `node adapters/codex/desktop.mjs`（远程 Mint 加 `--ssh mint`），从 **更多 → 自定义边栏** 勾选 **记忆后台**，即可在应用内打开共享的黑白控制台。默认补记会额外使用 Codex 模型额度。配置、关闭补记与服务管理见 [Codex 适配器指南](adapters/codex/README.md)。

### 通用 MCP 客户端

[`adapters/mcp/`](adapters/mcp/README.zh-CN.md) 是面向 Cursor、Claude Desktop、Gemini 网页版等 MCP 客户端的 stdio / Streamable HTTP 薄壳代理。它不直接打开 SQLite，支持物理 `--read-only` 模式，并在 HTTP 模式下内建 Bearer 鉴权与单用户 OAuth 2.0（PKCE、刷新令牌轮换、scrypt 口令哈希）。

### 通过 SSH 跨机共享

在数据库所在机器启动一个 daemon。DSH 中选择**记忆后台 → 设置 → 调度与策略 → 服务连接 → 远程记忆**，填写可非交互登录的 SSH 别名，测试并保存。若本地 `9123` 已占用，可改用 `http://127.0.0.1:9124`（手动配置需同步修改 `baseUrl` 与 `tunnelLocalPort`），并用 `/api/health` 的数据库 ID 固定 `expectDbId`。

也可手动维护转发：

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

手动维护隧道时，请在客户端宿主环境变量设置 `EVENTMEM_NO_LOCAL_LAUNCH=1`，防止隧道断开时误拉起竞争的本地 daemon。

**验证交接：**在一个宿主（如 DSH）记一条易辨认的结果，到另一个宿主（如 Hermes 或 Antigravity）的新会话召回它，并用 `expand` 核对来源与项目。

## 工作流程与架构

1. **记录。** Agent 通过 `evt_add` 显式写入事件（支持可选 `user_cue`、项目、`links` 及长 `artifact`），或由适配器在回合末请宿主辅助模型抽取 0–3 条。
2. **连边。** worker 选取候选对，在送入判边模型时连同事件正文一并传入可选的 `user_cue` 语义上下文；每轮开始探测一次有序决策链路并锁定首个可用后端跑完整轮，失败不推进游标，也不在轮中混用模型分布。
3. **召回。** 自 v0.7.0 起默认启用**纯向量排序**（`rrf_vec_weight: 1.0`、`rrf_fts_weight: 0.0`、`min_score: 0.62`、`top1_margin: 0.05`）并叠加项目内近因衰减；编码器不可用时自动退回 FTS5，显式设置 `rrf_fts_weight > 0` 可恢复加权混合 RRF。支持时间查询 `after`、`before`、`around`（`window_days`）与 `include_stale`。命中失效事件时，解析出的 `[当前]` 末端提升到原顺位，失效直命中本身软降权（`STALE_RANK_PENALTY = 6`）。旧版项目骨架段已移除（由 `summary.md` + `context.md` 替代），`project_hint` 与 `project_context` 按会话去重。
4. **沉淀（Dreaming）。** 增量与深度整理消费 `dream_change_log` 单调游标，挂载结构化事件证据，维护版本化认知，并以崩溃安全事务更新受管 Markdown。增量整理允许跨作用域只读参考，写入与 `evidence` 仍严格限于当前作用域。

`eventmem_core` 负责存储（**SQLite schema v17** + Markdown 前置记忆）、召回、判边与 Dreaming。Hermes 本机进程内调用 core（dashboard 的档案/梦境/设置走 daemon 代理）；DSH、Antigravity、Codex 与 MCP 仅通过 daemon HTTP 数据面（`/api/mem/*`）访问，不直接打开 SQLite。共享前端资源位于 `shared/graph` 与 `shared/theme`。

数据库与 API 取值在中英界面下统一保持中文：类型 `决定 / 尝试 / 结果 / 变更 / 教训`；关系 `改变 / 否定 / 重复 / 因为 / 细化`。

### 安全边界

- SQLite 与 WAL 必须放在本机磁盘（禁止网络共享目录），**每个数据库只跑一个 daemon**。
- daemon 默认绑定回环地址，非回环绑定未配 `--token` / `--token-file` 会被拒绝。回环模式同时校验 `Host` 与 `Origin` 以防 DNS rebinding 与跨站 POST，并对请求体/响应体设大小上限。
- `settings.yaml` 写入权限收敛为 `0o600`；Dreaming Provider 的 `api_key` 同源绑定（修改 `base_url` 源时自动清除），禁止引用 `EVENTMEM_*` 环境变量，跨源重定向自动剥离认证头。
- Hermes 目录版完全剥离本地 Dreaming 凭据路径，可选密钥仅经 profile secret scope 获取。
- 本地存储不等于本地推理：你配置的远程抽取、向量、判边或 Dreaming 端点会收到对应待处理文本。

## 离线评测（LoCoMo）

以下数据仅衡量离线检索与带边演进效果，不代表端到端 LLM 问答准确率或自动抽取质量。数据集与模型权重不随仓库分发。

在 LoCoMo 官方 `observation` 原子事实（10 段对话，1,982 题计分；Reachable 口径 `N=1,296`，排除 C5 对抗题）上使用本地 `Qwen3-Embedding-0.6B` ONNX 与 FTS5：

| 配置 | Fuse@10 | InBlock-Hit / Full | AvgTok |
| --- | ---: | ---: | ---: |
| `fts_only` | 71.0% | 72.8% / 62.2% | 389 |
| `vec_only` | 86.5% | 88.1% / 76.5% | 394 |
| `hybrid_default`（`1.0 : 0.30`，600 tok / 12 items） | 85.8% | 87.6% / 75.8% | 392 |
| `hybrid_wide`（2,000 tok / 24 items） | 85.8% | 92.4% / 82.2% | 734 |

由于默认预算下 `vec_only`（`86.5%` Fuse@10、`88.1% / 76.5%` InBlock）优于 `1.0 : 1.0` 和 `1.0 : 0.30` 混合融合，v0.7.0 将默认策略切为纯向量排序（`rrf_fts_weight: 0.0`），无编码器时自动退回 FTS5。

在 `conv-26` 上经本地 4B 判完 1,550 对事件后，`margin` 保持 `0.15`。配合 `STALE_RANK_PENALTY = 6`，带边召回维持 InBlock-Hit `86.78%` / InBlock-Full `76.03%`，`[当前]` 解析命中从 20 题升至 35 题，冗余失效命中从 40 题降至 13 题。复现与分类明细见 [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md)。

## 文档导航

| 主题 | 文档 |
| --- | --- |
| Core、宿主与数据流 | [架构](docs/architecture.md) |
| 星图交互与共享渲染层 | [星图指南](docs/graph-atlas.md) |
| 关系含义、证据与阈值 | [关系与连边](docs/relations.md) |
| 预览/应用与历史安全 | [重校准安全机制](docs/recalibration-safety.md) |
| 决策协议、后端包与模型 | [后端](docs/backends.md) · [后端包示例](examples/backends/) |
| 配置优先级、预算与 Dreaming | [设置](docs/settings.md) · [`examples/dreaming.yaml`](examples/dreaming.yaml) |
| HTTP 数据面与鉴权 | [API](docs/api.md) |
| 宿主适配器 | [DSH](adapters/dsh/README.md) · [Antigravity](adapters/antigravity/README.md) · [Codex](adapters/codex/README.md) · [MCP](adapters/mcp/README.zh-CN.md) · [Hermes 目录版](adapters/hermes-catalog/eventmem/README.md) · [早期交接（历史资料）](docs/ADAPTER-BRIEF.md) |
| 基准测试 | [冒烟测试](benchmarks/README.md) · [LoCoMo 评测](benchmarks/locomo/README.md) |
| 版本记录 | [CHANGELOG](CHANGELOG.md) |

<a id="limitations"></a>

## 局限与取舍

- 面向会变化的事实与项目历史；纯静态文档集合用普通 RAG 更简单。不会自动导入其他记忆系统的旧切片，Agent 也可能选错项目。
- 自动判边与 Dreaming 都有可能出错。策略倾向于省略证据不足的边；衡量准确率/召回率仍需人工标注数据。
- `evt_add` 在事件落库后校验传入的 `links`，失败项写入 `edge_errors`，不会回滚已写入的事件。
- 这是个人项目，不是托管服务，也不是不可变审计日志。事件、关系与受管笔记均可编辑或永久删除。升级前请备份 `events.db` 与 `front/`。

## 为什么做它

最初是为了跑在无显卡小主机上的个人 Agent：切块召回总返回混杂过时参数的段落，看不出哪里变了，Agent 只能猜，甚至把旧数字当成当前值。我希望「变化」本身以及基于它沉淀出来的认知，都是可追溯、可纠错的数据。

## 开发与许可

[CI 工作流](.github/workflows/tests.yml)在 Ubuntu（Python 3.11 与 3.12）运行全部 `tests/test_*.py`、校验 Hermes 目录版副本、执行无模型无网络的 `benchmarks/run.py` 冒烟；独立任务测试 `adapters/mcp`；Ubuntu 与 Windows 上用 Node 22 跑 DSH / Antigravity / 前端回归与语法检查，校验星图生成物和 Windows 安装器契约。

项目按 [MIT License](LICENSE) 发布。第三方模型权重不随仓库分发，遵循各自许可。
