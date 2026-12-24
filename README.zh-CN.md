# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

[English](README.md) · **简体中文**

*记住「变化」本身。*

给 AI Agent 用的本地持久记忆。它把决定、尝试、结果、变更和教训记成事件，也可以把新事件与它改变的旧事件连起来。

![星图中的螺旋星系、有向关系边，以及底部的类型和关系筛选栏](docs/img/graph-view.png)

*截图使用测试宿主加载 DSH 控制台的简体中文界面，连接同一份临时合成演示库，不含个人记忆，也不是性能实测。*

## 为什么用 eventmem？

**事实会变。** 与其留两段互相矛盾的切片，让 Agent 自己猜哪段是最新的，不如把变化也记下来：

```text
[11-05] 决定  小主机用 256 GB SSD 做系统盘。
[11-06] 变更  系统盘换成 2 TB NVMe。→ 改变上面的决定
```

如果召回命中旧决定，且库里已有这条关系，系统可以标记旧决定已被取代，并带出新事件。漏判和误判仍会影响 Agent 看到的内容，见[局限与取舍](#limitations)。

**工作会在宿主间交接。** DSH 把一次部署结果记进项目，Hermes 可以在另一个会话里召回它，反过来也一样。两端共享的是同一份 eventmem 数据库，不是对话历史。能否召回取决于实际写入的内容和查询。

## 记忆后台：四个工作空间

从 DSH 侧栏或 Hermes 桌面版状态栏打开**记忆后台**。宿主控制台支持简体中文和英文，但 Hermes 的星图内仍有中文控件。外观可跟随宿主深浅色模式，也可固定为**浅色**（Paper）或**暗黑**（Obsidian），不继承宿主的强调色。

### 档案

在档案里编辑常驻偏好，也可以打开项目，编辑一句话简介和较长的项目基本信息。项目卡和事件类型卡都能跳到星图。「会话活动」只显示事件数和活动时间，不是聊天记录或模型生成的摘要。保存偏好时会核对编辑前的 Markdown 原文，避免覆盖其他地方刚写入的改动。

![档案中的常驻偏好、项目档案和事件统计](docs/img/archive.png)

### 星图

入口是「按日期探索」和「按项目探索」两张叠卡。从热力日历选一天，或选一个项目，即可进入对应的螺旋星系。支持平移、缩放，可在底栏筛选类型和关系，也可按日期、项目和会话收窄范围。配置编码器后可用语义文本搜索；没有编码器也能查 `#56` 这样的编号或 `30-42` 这样的区间。

选中原子（一条事件）或关系，即可检查和修正。**新建**会带入当前焦点或筛选中的日期和项目。删除原子须点第二次确认；原子及其关联边会在同一事务中永久删除。多选原子可批量修改类型或项目。

![星图入口：叠放的日期卡、项目卡和活动热力日历](docs/img/console-overview.png)

### 设置

控制台有四个平级空间：**档案**、**星图**、**梦境**、**设置**。「设置」保留**运行与配置**和**实时日志**两个子切页。**01 服务与调度**收拢队列与运行控制、服务连接、自动调度开关和最近几轮 pass；自动运行可在新事件到达后触发、按间隔检查，或按 daemon 所在机器的本地时间每天／每周运行，关闭自动运行后仍可手动触发。**02 模型与后端**按职责分组：关系判边（当前生效链路与节点）、本地运行时与模型管理抽屉，以及内嵌的梦境整理模型设置。**03 记忆预算**保留四格预算卡片。

**记忆预算**分别控制常驻偏好和项目基本信息注入的字符数（默认 3,000 和 4,000），以及事件召回和项目骨架的估算 token 数（默认 600 和 850）。调低预算不会截断磁盘上的原文；超限的偏好写入会被拒绝。保存未来的判边设置不会改写历史：历史重校准用已有判定预览影响，执行必须带匹配的预览令牌。已留痕的人工断边会保留，无法识别未留痕的旧删除。历史补算是单独的操作，会调用后端去判以前未判过的事件对。

![设置页中的调度、后端链路、最近几轮运行和记忆预算](docs/img/engine.png)

**Dreaming（认知整理）** 是独立顶级空间，展示自动整理状态、待审核队列和整理记录时间线。可在「设置 → 模型与后端 → 梦境整理」内嵌配置模型，或点「管理模型与端点」保存多个 API 端点，并分别为增量整理和深度整理选择模型与思考强度。支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages 三种协议，旧版单端点 `dreaming.llm` 配置仍然兼容。增量整理默认在累计 30 条变化、空闲 60 分钟或最早变化等待 24 小时后触发；条目写入受管 Markdown 后立即生效，审核状态不影响普通召回与注入。Deep Dreaming 从「梦境」空间发起只读探索与提案审阅，模型不可用或关闭 Dreaming 时原有读写和召回完全不受影响。最小配置见 [`examples/dreaming.yaml`](examples/dreaming.yaml)，参数与安全边界见[设置](docs/settings.md)和[数据面 API](docs/api.md)。

## 快速开始

| 能力 | 依赖 |
| --- | --- |
| 存储事件、按字面检索 | Python 3.11+、支持 FTS5 及 trigram tokenizer 的 SQLite；接入 Agent 还需宿主适配器。不需要 GPU 或判边模型。 |
| 语义召回与星图文本搜索 | 可选向量运行时，以及放到[模型目录](docs/settings.md)的 Qwen3-Embedding-0.6B ONNX 文件（`tokenizer.json` 和 `model_int8.onnx`）。没有编码器时，普通召回走 FTS5，星图仍可查编号。 |
| 回合结束时抽取事件 | 宿主有可用的辅助模型，本地或远程均可。 |
| 自动判定关系 | 运行 daemon，配置决策后端；可以选本地 CPU 后端。 |
| 完整控制台或跨宿主共享 | 启用完整的宿主集成，每个库只运行一个 daemon。跨机器时用 SSH 隧道访问 HTTP API。 |

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

安装器创建虚拟环境，安装 core、PyYAML 和可选向量运行时，在 `127.0.0.1:9123` 启动 daemon 并运行自检。全新安装默认按需运行，空闲 10 分钟后退出。小主机可用 `-Autostart` 启用登录自启并常驻；不带开关重装会保留已有自启，`-NoAutostart` 才明确移除。缺少 Python 时可以通过 `winget` 安装 Python 3.12；用 `-NoPythonInstall` 或 `-NoVector` 跳过相应可选步骤。设了 `HERMES_HOME` 时，数据目录是 `%HERMES_HOME%\eventmem`；否则用 `%USERPROFILE%\.hermes\eventmem`。

在 DSH 中打开**插件 → 添加插件**，选择 `D:\eventmem\adapters\dsh`。插件需单独安装，默认走本地模式。打开**记忆后台 → 设置 → 服务连接**；如果安装时用了 `-RequireToken`，把安装器打印的 `daemon.token` 路径填入 **token 文件（可选）**（`tokenFile`）。兼容版本、安装选项、手动自检命令见 [DSH 适配器指南](adapters/dsh/README.md)。

### Linux + Hermes

安装 Hermes 后，链接完整集成：

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

将以下配置合并到 `${HERMES_HOME:-$HOME/.hermes}/config.yaml`，不要移除已经启用的插件。完整控制台需要下面两个插件：

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

重启相关 Hermes 宿主进程并开启新会话；桌面版用 **Cmd/Ctrl+K → Reload desktop plugins** 重载桌面插件。`install.sh` 会链接 Hermes 插件并启动 daemon。全新安装默认按需运行，空闲 10 分钟后退出；用 `--autostart` 显式启用自启和常驻，不带开关重装保留已有自启，只有 `--no-autostart` 或 `--uninstall` 才移除。只需链接插件时用 `--links-only`。如果想手动启动，可在克隆目录下用 Hermes 的 Python 环境执行；解释器路径按实际安装位置调整：

```bash
em_home="${HERMES_HOME:-$HOME/.hermes}"
"$HOME/.hermes/hermes-agent/.venv/bin/python" adapters/hermes/run.py daemon \
  --hermes-home "$em_home" --db "$em_home/eventmem/events.db" --host 127.0.0.1 --port 9123
```

在另一个终端运行 `curl -fsS http://127.0.0.1:9123/api/health` 自检。daemon 的 `/` 是简化的运维网页；要用四个工作空间，请从桌面状态栏打开**记忆后台**。[Hermes 目录版](adapters/hermes-catalog/eventmem/README.md)是另一个安装选项，**只提供记忆 provider**，不包含完整的 daemon 或控制台。Antigravity 宿主可使用 [`adapters/antigravity/`](adapters/antigravity/README.md)。

Hermes provider 会按需拉起标准启动器：会话开始时只探测一次，仅当配置的回环端点返回连接不可用时才以分离进程启动（带 `--idle-timeout 600`）；连接期间每隔几分钟探测一次，显式停止后不再拉起。若 daemon 在另一台机器上、通过隧道访问（见[通过 SSH 跨机共享](#通过-ssh-跨机共享)），请在 Hermes 环境里设置 `EVENTMEM_NO_LOCAL_LAUNCH=1`，让 provider 不再对着转发端口启动本地 daemon；找不到启动器时本身保持静默。

### 通过 SSH 跨机共享

在数据库所在机器上启动 daemon，让它和 Hermes 使用同一个库。在 DSH 里打开**记忆后台 → 设置 → 服务连接 → 远程记忆**，填入可非交互登录的 SSH 别名，然后点**测试连接**、**保存并重新加载**。如果本地 `9123` 已占用，将 daemon 地址设为 `http://127.0.0.1:9124`，本地改走 `9124`，远端仍用 `9123`。手动配适配器时，要同时改 `baseUrl` 和 `tunnelLocalPort`，并让 `tunnelRemotePort` 对齐远端实际端口。把目标 daemon 的 health 返回中的数据库 ID 填入 `expectDbId`，免得适配器接到本地端口上另一个 eventmem 库。

也可以让 DSH 保持本地模式，连接 `http://127.0.0.1:9124`，手动运行转发；把 `my-server` 换成你的 SSH 别名：

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

**转发由你自己维护时。** 手动转发的回环端口和本机 daemon 在配置上完全一样，隧道断开时宿主可能去抢着启动另一个本地 daemon。请在对应宿主的环境里设置 `EVENTMEM_NO_LOCAL_LAUNCH=1`（DSH 适配器和 Hermes provider 都识别）；`mode: remote` / `tunnel: true` 本来就不会拉起本地 daemon，无需额外设置。

**试一次交接：**让 DSH 记一条容易辨认的结果，在新的 Hermes 会话里召回，用 `expand` 核对返回事件的来源和项目。也可以反过来试。这是建议的验证步骤，不保证某个查询一定命中。

## 工作流程与架构

1. **记录。** Agent 主动写事件，或适配器在回合结束时请宿主辅助模型抽取。日志等较长的材料可以作为 artifact 附在事件上。
2. **连边。** worker 选出候选事件对。每轮开始时，daemon 按顺序探测决策链路，整轮使用第一个可用后端。链路可组合 daemon 自管的本地模型、外部运行的服务和远端接口。判定失败的一轮不推进游标，也不会在轮中换模型；下一轮会重新探测。
3. **召回。** FTS5 和可选的本地向量检索找出相关事件，按加权 RRF 融合（默认向量 `1.0` : FTS `0.30`）：语义排序为主，精确字面命中仍参与排序。项目骨架优先选取未失效事件。命中已失效事件时，先把它解析出的 `[当前]` 末端提升到该命中的原 RRF 顺位，再对失效直命中本身软降权（顺位后移 6 位），既保留相关演变前史，也避免低相关过时事实挤占 12 条召回预算。已有关系可以带出纠正记录和邻近上下文。Agent 可用 `mem_recall`、`mem_neighbors` 和 `expand` 搜索、追踪关系及查看原文。常驻偏好和项目笔记是独立于 SQLite 事件表的 Markdown；宿主可将偏好作为稳定的系统上下文、将项目笔记按回合注入。

Core（`eventmem_core`）负责存储、召回和判边逻辑。Hermes 在本机调用 core；DSH 通过 daemon 的 HTTP 数据面（`/api/mem/*`）访问，不直接打开 SQLite。宿主界面由 `shared/graph` 和 `shared/theme` 的共享源码生成。在 Hermes 中，档案、梦境和设置通过 dashboard 代理访问 daemon；星图则用自己的 dashboard API 访问当前 profile 的数据库。改了 daemon 的目标库不会自动切换 Hermes 星图，应确认两边指向同一个库。

界面和面向模型的文案可以本地化，数据库和 API 的取值仍为中文：类型是 `决定/尝试/结果/变更/教训`（decision、attempt、result、change、lesson）；关系是 `改变/否定/重复/因为/细化`（change、negate、repeat、because、refine）。

**安全边界。** SQLite 和 WAL 留在数据库主机的本地磁盘，不要放网络共享目录。每个数据库只运行一个 daemon。daemon 默认绑定回环地址；非回环绑定未配置 Bearer Token（`--token` 或 `--token-file`）会被拒绝。配置 token 后，除只返回最少信息的 `/api/health` 外，API 请求都要鉴权；静态页面资源可直接访问。带外站 `Origin` 的 POST 会被拒绝，不带 `Origin` 的服务端调用仍可访问。共享机器应启用 token，把服务留在可信回环上，跨机用 SSH，而不是暴露在不可信网络中。本地存储不代表模型调用也在本地：远程抽取模型和决策后端会收到需要处理的文本。

## 实测与召回调优

这里的测量只覆盖离线检索召回和带边演进效果，不代表端到端 LLM 问答准确率，也不代表自动事件抽取质量。数据集与模型权重不随仓库分发。

在 LoCoMo 官方 `observation` 原子事实（10 段完整对话，1,982 题计分；Reachable 口径 `N=1,296`，已排除 C5 对抗题）上，使用本地 `Qwen3-Embedding-0.6B` ONNX 编码器与 FTS5：

| 配置 | Fuse@10 | InBlock-Hit / Full | AvgTok |
| --- | ---: | ---: | ---: |
| `fts_only` | 71.0% | 72.8% / 62.2% | 389 |
| `vec_only` | 86.5% | 88.1% / 76.5% | 394 |
| `hybrid_default`（`1.0 : 0.30`，600 tok / 12 items） | 85.8% | 87.6% / 75.8% | 392 |
| `hybrid_wide`（2,000 tok / 24 items） | 85.8% | 92.4% / 82.2% | 734 |

默认 `rrf_fts_weight` 从 `1.0` 下调至 `0.30`（向量权重保持 `1.0`，即从 `1.0 : 1.0` 变为 `1.0 : 0.30`），Fuse@10 总体 +1.3 pp（C1 +3.7 pp、C3 +6.3 pp），InBlock-Full +1.2 pp；`top_k=20` 与 600 token / 12 items 预算保持默认（放宽 `top_k` 到 40 反而拉低 Fuse@10），`hybrid_wide` 则展示更大预算的收益，平均 token 接近翻倍。

在 `conv-26` 上由本地 4B 真实跑完 1,550 对判边后，`margin=0.15` 以下的 5 条改变/否定边界样本多数是细化或并行事件，因此 `margin` 保持 `0.15` 不变。引入 `STALE_RANK_PENALTY = 6` 后，带边召回仍为 InBlock-Hit 86.78% / InBlock-Full 76.03%，同时 `[当前]` 解析命中从 20 题升至 35 题，冗余失效命中从 40 题降至 13 题。

复现方式与分类明细见 [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md)。

## 文档导航

| 主题 | 文档 |
| --- | --- |
| Core、宿主与数据流 | [架构](docs/architecture.md) |
| 控制台交互和共享绘制层 | [星图指南](docs/graph-atlas.md) |
| 关系含义、判定证据和阈值 | [关系与连边](docs/relations.md) |
| 预览与应用、人工修改和历史边界 | [重校准的安全机制](docs/recalibration-safety.md) |
| 决策协议、后端包与模型 | [后端](docs/backends.md) · [后端包示例](examples/backends/) |
| 配置优先级、调度与召回预算 | [设置](docs/settings.md) |
| HTTP 数据面、身份与鉴权 | [API](docs/api.md) |
| 宿主集成 | [DSH 适配器](adapters/dsh/README.md) · [MCP 适配器](adapters/mcp/README.md) · [Hermes 目录版 provider](adapters/hermes-catalog/eventmem/README.md) · [早期适配器交接（历史资料）](docs/ADAPTER-BRIEF.md) |
| 可复现实验和测量范围 | [基准测试](benchmarks/README.md) · [LoCoMo 离线评测](benchmarks/locomo/README.md) |

[`adapters/mcp/`](adapters/mcp/README.zh-CN.md) 是通用客户端入口：以 stdio 或 Streamable HTTP 把 Cursor、Claude Desktop、Gemini 网页版等 MCP 客户端接到 Daemon 的薄壳代理。它不打开 SQLite，支持物理只读模式；安装与安全说明见 [MCP 适配器 README](adapters/mcp/README.zh-CN.md)。

<a id="limitations"></a>

## 局限与取舍

- eventmem 面向会变化的事实和项目历史。只检索静态文档时，普通 RAG 可能更简单。其他系统的旧切片不会自动导入，Agent 也可能选错项目。
- 自动判边会错。策略倾向于不写证据不足的边；边少并不等于更准。要衡量误判和漏判，仍需要人工标注数据。没有边也能搜索事件，但系统未必能识别它们的关系。
- DSH 的 `evt_add` 在事件写入后落库通过校验的 `links`；失败项写入 `edge_errors`，不会回滚已写事件。后台判边和星图的人工关系编辑仍是独立路径。
- 这是个人项目，不是托管服务，也不是不可变的审计日志。事件和关系可以修改或永久删除。请备份重要数据；接口和数据库结构可能变化。

## 为什么做它

我最初把 eventmem 写给我自己的 Agent，跑在一台没有显卡的小主机上。切块召回常给出一整段文字，里面有些事实早已过时，却看不出什么变了。Agent 只能猜，猜错时就把旧参数当成当前值。我想把「变化」本身写成数据：一条能追溯、能纠正的关系，不必每次召回都重新猜。

## 开发与许可

[CI 配置](.github/workflows/tests.yml)在 Ubuntu 上用 Python 3.11 和 3.12 运行 `tests/test_*.py`，检查 Hermes 目录版副本并跑基准冒烟；独立的 `mcp-adapter` 任务安装 `adapters/mcp`，在 Python 3.11 和 3.12 上运行三个 MCP 协议测试文件。在 Ubuntu 和 Windows 上用 Node 22 跑 DSH 适配器和宿主契约，以及工作流显式列出的 `tests/test_*.cjs` 和 `tests/test_dsh_front.mjs` 前端回归：档案／偏好、预算、调度、工作空间布局，以及星图的画布、几何、筛选、选区、飞行和主题。CI 还检查星图生成物和适配器语法；另有 Windows 安装契约与 DSH 包元数据解析检查。

`python benchmarks/run.py` 是无模型、无网络的 CI 冒烟，只测字面召回排序和词法关系基线，不代表语义召回或判边模型准确率。如需用本地 0.6B 编码器和 4B 判边模型做语义召回与带边消融，见 [`benchmarks/locomo/`](benchmarks/locomo/README.md)。项目按 MIT 许可发布，见 [LICENSE](LICENSE)。第三方模型权重不随仓库分发，其许可另行规定。
