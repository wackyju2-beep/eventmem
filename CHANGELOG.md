# 更新日志

## [0.7.3] - 2026-12-29

### 安全 / 隐私

- **HTTP 编码器默认不再外发项目 `context.md`**：`OpenAIEmbeddingEncoder` 新增 `is_remote = True`，`EmbeddingPolicy` 新增 `send_project_context: bool = False`。在 `recall.rank_projects()` / `_context_vector()` 中，HTTP 编码器默认跳过 `context.md` 向量化（按剩余权重重新归一化，仍保留纯本地 `_context_lexical_scores()`）；仅在用户显式设置 `embedding.send_project_context: true` 时才会发送 `context.md`。本地 ONNX 与无编码器部署行为不变。
- **补全 HTTP embedding 发送范围披露**：更新 `README.md`、`README.zh-CN.md`、`docs/settings.md` 与 `adapters/hermes-catalog/eventmem/README.md`，明确列出 HTTP 编码器会收到事件文本（类型/项目名/可选用户问题摘要）、查询文本、活跃项目名称与 `summary.md`，并说明 `context.md` 仅在显式开启后发送。

## [0.7.2] - 2026-12-28

### 默认策略变更

- **判边模型默认关闭（`edges.schedule: off`）**：基于 BEAM-100K（400 题）与 BEAM-1M/1 实测，开启与关闭判边在单次召回 QA 上差异仅在 `±0.01` 以内，而大库判边耗时以小时计。v0.7.2 回退至纯本地向量 RAG + Dreaming 模式以简化项目并免除 GPU 门槛；如需原来的「随时间变更追踪」与星图连边功能，可在设置中随时开启。已显式配置 `edges.schedule` 的老用户不受影响。
- 默认 `eco` 召回预算调整为 `700` tokens、最低相似度调整为 `0.60`。

### 新增

- **召回与判边预设**：新增 `Eco / Normal / Effort / 自定义` 三档召回预设，并将判边候选预设统一为相同分段滑块设计语言，不再藏在深层页面。
- **判边置信度门控与上下文边**：`<0.70` 的弱 `改变`/`否定` 边不再触发 `[已失效]` 标记或降权，`0.70–0.85` 线性软降权，`>=0.85` 满额降权；高置信度（`>=0.75`）`因为`/`细化` 边参与 Tier-1 1-hop 扩展并在块内渲染紧凑锚点。
- **已摘头补充通道（`cap=3`）**：判边候选除活跃链头 top-10 外，补充与待判事件 `cos>=0.70` 且未被 `cos>=0.90` 覆盖的历史事件 top-3。
- **独立中英切换**：面板语言（`ui_language`）与提示词语言（`language`）支持独立切换。
- **Codex 完整集成**：新增 hooks、HTTP 工具及桌面端侧边栏共享 React 控制台入口（含脑形图标）。
- **Dreaming 增强**：支持全文 `EDIT_DOC` + 严格预算约束、Diff 审核/回滚、高信号空闲触发、即时范围/固定/日历定时调度。
- **实测附录（`docs/benchmarks.md`）**：汇总 BEAM-100K、2×2 `Dreaming × 判边` 消融与 BEAM-1M/1 实测数据及待解问题。

### 改进

- 召回改为时间序渲染、`user_cue` 随提示词语言本地化、`invalid_mark` 附带 `#id`；写入向量文本 `_event_embed_text()` 在英文模式下使用 `Q: ... | ...` 而非硬编码中文。
- 8 步新手引导的判边步骤标明为可选（默认关闭）；重写中英文 `README.md` / `README.zh-CN.md`，同步 `docs/settings.md`。

### 修复

- 修复 Dreaming `global` 别名、可恢复工具参数错误、英文 summary 长度与 JSON 重试、Deep Dreaming `__doc__` 替换与非法 `file` 参数恢复。
- 兼容 DSH 0.4 并容错冷启动 daemon 召回；修复定时调度倍数校验提示的中英翻译。

## [0.7.1] - 2026-12-26

### 新增

- 判边输入纳入可选 `user_cue` 语义上下文，提高关系判边准确度。
- 控制台设置页重组为 5 个子标签页（模型与后端、调度与策略、维护与重建、外观、实时日志）；本地 Embedding 与本地 GGUF 判边模型支持独立安装管理，判边链路改为纵向可拖拽节点列表。
- 新增 8 步图文使用指南弹窗（`记忆后台使用指南`）、星图径向/螺旋布局、悬停十字准星、FLIP 预览变形切换、右侧并排对比面板及顶栏可点击运行状态读数。

### 改进

- 增量 Dreaming 放开跨作用域只读参考（标注 `outside_scope` / `reference_only`），写入与 `evidence` 仍严格限当前作用域；可恢复工具参数错误改为返回工具结果而不中止整轮整理。
- 统一 Dreaming 常规/深度模型下拉选择与清除深度模型文案；重写中英文 README 以反映 v0.7.1 控制台与工作流。

### 修复

- 集中修复 v0.7.0 发版后多轮审查发现的 Core、Daemon、适配器、MCP OAuth、安全边界、遗忘清理、脱敏顺序、目录版同步、竞态与跨平台可移植性问题。
- 修复前端轮询 DOM 稳定性、动画清理、亮色模式布局、预览变形滚动条闪烁及 `test_36_R01` 回归测试夹具。

## [0.7.0] - 2026-12-24

### 新增

- Dreaming M1：认知版本、证据、审核状态机与受管 Markdown 局部同步（`user-preferences.md`、项目 `summary.md`/`context.md`）；增量调度按变化游标触发；独立 OpenAI-compatible `dreaming.llm` 客户端与只读探索工具；最小管理 API（claims 查询/确认/恢复、runs 查询）。
- Dreaming M2：Deep Dreaming 分窗发现、核验、提案审阅、修订追问、批量应用/回滚与预算/Cancel/Resume；控制台 Archive 与 Engine 的 Dreaming 配置、队列、条目审核和运行详情。
- Dreaming M3：写意图日志与启动恢复（外部编辑冲突不覆盖）；事件遗忘级联清理派生 Markdown/证据/版本/提案并脱敏历史；配置、运行详情与日志的凭据脱敏；Engine 内嵌条目审核与全量运行历史。
- 新增 Antigravity 适配器（`adapters/antigravity/`）：提供 MCP 工具、Hooks 预取/回合末抽取与内置 MCP App 控制台。

### 改进

- 受管写入统一使用带乐观锁与长度校验的原子事务；重复 apply/rollback 幂等，重复提案自动抑制，失败不推进游标。
- 文档补充 Dreaming API、架构、设置与最小配置示例（`examples/dreaming.yaml`）。
- Hermes catalog 目录版凭据隔离：生成副本移除 Dreaming 客户端的本地 `api_key`/`api_key_env` 读取与 settings 写入时的密钥保留钩子，目录版不提供 Dreaming 凭据存储；同步器对新增凭据边界做严格校验。

## [0.6.6] - 2026-12-16

### 新增

- 通用 MCP Adapter（`adapters/mcp/`）：通过 stdio 或 Streamable HTTP 把 Daemon 的召回、上下文热身、事件/关系轨迹和写入能力暴露给任意 MCP 客户端（`mem_recall`、`mem_warmup`、`mem_trace`，非只读模式下才注册 `evt_add`）。`--read-only` 在注册阶段不注册写入工具；HTTP 模式内建 Bearer 鉴权、`Host`/`Origin` 校验、日志脱敏，并提供单用户 OAuth 2.0（PKCE、授权码、刷新令牌轮换、scrypt 口令哈希），用于 Gemini 自定义连接器等不支持静态 Bearer 的远程客户端。
- MCP Adapter 本地 Daemon 按需拉起：对显式 `http://` loopback `--daemon-url`，Tool 调用发现连不上时以 detached 进程启动已有安装并轮询 `/api/health`（最多 6 秒，`--idle-timeout 600`，无 keepalive 定时器；Windows 走 `%ComSpec% /d /c daemon.cmd`，POSIX 走 `daemon.sh` 或 `venv/bin/eventmem-daemon`）。并发冷启动只拉起一次；可用 `--no-local-launch`、`EVENTMEM_MCP_NO_LOCAL_LAUNCH=1` 或共享 `EVENTMEM_NO_LOCAL_LAUNCH=1` 关闭，子进程环境剔除 MCP 侧变量。

## [0.6.5] - 2026-12-14

### 新增

- 时间查询与历史视角召回：`recall()` / `POST /api/mem/recall` / `mem_recall` 新增 `after`、`before`、`around`、`window_days`、`include_stale`。`after`/`before` 为闭区间（日期串按当天 00:00:00 / 23:59:59 处理）；`around` 先按相关性捞出 `max(top_k, 40)` 候选池，再用 `1 / (1 + (Δt/τ)²)` 与相关性 RRF 名次做归一化加权融合（相关性 0.65、时间 0.35），不把两个量纲线性相加；`include_stale=True` 跳过失效降权、不做 `[当前]` 替换，保留旧决定按原始相关度参与排序。
- 项目路由纳入 `context.md`：`context.md` 整篇单向量编码（独立 `_CONTEXT_VECS` LRU），四路语义权重改为名称 `0.12`、简介 `0.15`、基本信息 `0.18`、近期事件质心 `0.55`，缺失分量自动重归一化；新增跨项目特异性词法加分（极简 IDF，超过半数项目共有的词忽略，单项目封顶 `0.18`）。
- 项目近期事件质心改为指数衰减加权：以项目内最新带向量事件为零点、`project_centroid_half_life_days`（默认 `14.0`）为半衰期，`project_centroid_recent` 默认由 `30` 调到 `60`；零点不随 `now` 漂移，`_CENTROID_VECS` 的 LRU 不会随时间失效。

### 改进

- 有效性校验与图展开解耦：`Store` 新增 `batch_edges_into()`（单条 `WHERE dst IN (...)` 批量查外部 `改变`/`否定` 入边），`recall()` 对骨架候选与命中/链展开候选统一做一次外部入边检查，图仍只展开一跳。
- 跨轮去重按解析状态记账：`RecallState.seen_state` 记录每个事件上次渲染时的 `(状态, 标记/链头)`，状态未变仍只给 `#id 同上文`，状态变化（如后台补了 `否定`/`改变` 边）则重新展开正文；`seen_ids` 保留为兼容视图。只有真正渲染进输出块（正文或指针）的条目才写回状态，预算截断不误记。
- `around` 排序不再被渲染阶段的「组内 ts 倒序」重排，融合名次直接决定块内顺序。
- 发版工作流可手动重跑：`release.yml` 先 `gh release view` 再决定是否 `gh release create`，重复发同一个 tag 不再红叉。

### 修复

- 严格时间窗仍被窗外事件污染：`push()` 统一拦截 `after_ts`/`before_ts` 之外的事件，1 跳邻居、追头与会话邻居不再塞进时间切片（预算紧张时也不再挤掉窗内命中），但失效校验仍走全库，窗内事件被窗外事件取代/否定时照样带 `[已失效·被MM-DD取代/否定]`。
- 骨架段「同上文」漏掉后台纠正：`shown = seen_shown()` 移到批量失效校验之后取值，首轮看过的事件被后台否定后，次轮骨架首次渲染时重新展开正文而不是只给 `#id 同上文`。
- `project_centroid_half_life_days` 在项目路由中不生效：`rank_projects()` 调用 `_project_centroid()` 时补传半衰期，配置改动不再只在骨架质心生效。
- `around` 候选池在时间重排前被截断：改为先对 `max(top_k, 40)` 的候选池做时间近邻融合，再截到 `max(top_k, 20)`，第 21–40 名的当天相关事件也能进入前排。
- `context.md` 弱词法命中绕过 `project_suggest_min_score`：`lexical` 字段拆成显式项目名的 `name_lexical`（决定免阈值唯一命中特权）与 `context_lexical`（仅参与总分），避免 0.09 分的泛词命中把项目自动选定。
- 中间节点失效标记缺失：命中 `#1` 时，1 跳外的 `#3 否定 #2` 不再让 `#2` 以「未失效普通事实」裸露给主模型，而是如实标成 `[已失效·被MM-DD否定]`，也不会被误标 `[当前]`。
- 跨轮去重吞掉刚发生的纠正：首轮展示过 `#1` 后，下一轮库内新增 `否定`/`改变` 边时不再只回 `#1 同上文`。
- 历史时间窗被近期事件挤空：`after`/`before` 闭区间下推到 `Store.fts_search()` / `Store.iter_vecs()` 的 SQL（`e.ts >= ?` / `e.ts <= ?`），不再先取全局 top-40 再过滤；不支持时间窗参数的旧 `Store`/`FakeStore` 按 `TypeError` 回退为无参调用，`recall()` 保留后置过滤兜底。
- 附件历史检索被近期同关键词日志挤空：`Store._artifact_hits()`（`artifacts_fts` 臂）与 LIKE 兜底臂都把时间窗以 `EXISTS` 放进 `LIMIT` 之前的 `WHERE`，不再先取全局 Top-N 再按事件时间过滤；严格查历史某天时，窗内附件不会再被窗外几十条近期日志挤出榜单。
- `context.md` 词法加分误命中单词内部子串：ASCII token 改用词边界正则（`(?<![A-Za-z0-9_])…(?![A-Za-z0-9_])`），`go`/`id` 不再命中 `good`/`video`；中文仍按子串匹配。

## [0.6.4] - 2026-12-12

### 新增

- LoCoMo 离线评测套件：新增 `benchmarks/locomo/`，基于官方 `observation` 原子事实构造独立 SQLite 缓存，覆盖纯检索与 4B 判边消融、Fuse/InBlock 双层指标和漏召回自动归因；数据、缓存、结果目录保持 `.gitignore` 忽略。

### 改进

- 加权 RRF 融合：`RecallPolicy` 新增 `rrf_vec_weight`（默认 `1.0`）与 `rrf_fts_weight`（默认 `0.30`），在保留 FTS 字面兜底的同时避免 1:1 融合稀释 0.6B 向量排序；同步更新 `docs/settings.md` 与配置校验。
- 骨架段去腐与当前值解析修复：`_skeleton()` 按角色优先挑选未失效事件（全失效时回退）；修复 RRF 命中落在 `skeleton_ids` 且已失效时跳过 `resolve_current()` 导致 `[当前]` 丢失的问题。
- 命中段秩偏移软降权：引入 `STALE_RANK_PENALTY = 6` 与分层优先队列，将失效直命中解析出的 `[当前]` 提权至原 RRF 顺位，失效直命中本身后移 6 位（保留高相关演变前史、挤出低相关失效噪音），顺带拖出的非直命中失效链成员与同会话邻居顺延至后置梯队。

## [0.6.3] - 2026-12-10

### 新增

- 文本向量兼容层：`embedding` 策略支持本地 ONNX（任意句向量模型、目录 manifest、动态输入输出、原生维度 `dim: 0`、pooling/前缀/normalize 可配）与 OpenAI 兼容 `/v1/embeddings`（含 llama.cpp `/embedding`），编码器签名与 `meta.embed_signature`/`embed_dim` 守卫、`models reembed` 与 `POST /api/embed/reembed` 重算全库向量。
- 关系判别兼容层：新增 `llama-logprobs`、`openai-logprobs`、`chat-json` 三种协议，pack 支持 `endpoint_path`/`prompt_style`/`chat_wrapper`/`read_twice`/`temperature`/`top_logprobs` 等可选字段；`knowline` 提示词与官方 `PelaAI/KnowLine-4B-Gen5.5` 渲染器逐字节一致。

### 改进

- 判别协议与 pack 字段全部向后兼容，旧 pack 与旧库无需迁移即可继续使用；SQLite schema 仍为 v12。
- 新增 `examples/backends/knowline-llama-logprobs` 与 `ollama-chat-json` 示例，补充向量与判别兼容层测试。
- `/api/health` 的向量兼容性探测加 30 秒缓存（与 `capabilities` 一致），配置保存、重算向量与模型安装后立即失效。

### 修复

- CI（仅安装 PyYAML）下 `tests/test_embed_compat.py` 顶层 `import numpy` 直接失败；改为可选导入，两个 ONNX 用例在无 numpy 时跳过，其余用例改走纯 Python 路径。

## [0.6.2] - 2026-12-09

- 新安装默认按需运行，空闲 10 分钟后关停。已有开机自启保持常驻；可显式启用或移除自启。
- DSH 与 Hermes 可共用本机服务，控制台可以查看运行模式并手动停止服务。
- 六步指南在空白的偏好、项目和星图中显示只读示例。示例不写入记忆，关闭指南即消失。

## [0.6.0] - 2026-12-09

### 新增

- 支持编辑常驻用户偏好和项目档案，并配置记忆预算。
- 支持项目路由拒识门槛与词法匹配、回合末候选归类，以及显式 `unfiled` 解除会话项目绑定。
- DSH 与 Hermes 适配器能力对齐，包括 `front_update` 和 `evt_add` 的 `links`。

### 改进

- 统一 Windows 和 Mint 双端源码树，以 Windows 仓库为源码权威。
- 优化星图交互、视觉效果与批量删除；调度卡片按运行模式展示所需字段。
- 增加项目质心与向量的 LRU 缓存，优化召回；更新中英文 README 和截图。

### 修复

- 修复 Windows daemon 单实例锁，避免多个实例同时占用同一数据库。
- 修复 Hermes 自动抽取继承已归档会话项目的问题；补充双端项目路由测试和 CI 检查。
