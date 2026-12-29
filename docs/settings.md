# 参数

所有阈值都在 core 里定义一次（`core/eventmem_core/settings.py` 的 dataclass 默认值），
adapter 只负责**从哪读**。Hermes adapter 读 `~/.hermes/config.yaml` 的这一段：

```yaml
plugins:
  entries:
    eventmem:
      settings:
        edges:
          margin: 0.15
        recall:
          budget_tokens: 600
        decision:
          url: http://127.0.0.1:18090
```

写法：**嵌套（上面这种）和点号（`edges.margin: 0.15`）都认**。旧版的
`plugins.entries.eventmem.config` 也还能读。

三条契约（`tests/test_settings.py` 钉住）：

1. **不写 = 使用下表的默认值**。
2. **未知键**：告警 + 忽略，不影响其它键。
3. **坏值 / 越界**（`margin: 1.7`、`heads_vec_top_k: 0`、`neighbour_rels: [nope]`）：
   告警 + 该项回落默认，其它项照常生效。

改完要**重启 worker**（配置在进程启动时读一次）；会话侧在下一轮 `initialize()` 生效。

## 顶层

| 键 | 默认 | 说明 |
|---|---|---|
| `db_path` | `<hermes_home>/eventmem/events.db` | adapter 填的；core 只负责打开 |
| `language` | `""`（自动） | `zh` / `en`；空 = 宿主语言 → config → en |
| `max_events_per_call` | `3` | 一次 `evt_add` 的上限，工具 schema 同步显示 |
| `models_root` | `<hermes_home>/eventmem/models` | ONNX 编码器目录（向量臂）；没有该目录时回退到旧的 `localmem/models` |

## `edges` — 夜间连边

| 键 | 默认 | 说明 |
|---|---|---|
| **`margin`** | **0.15** | **top1 概率 − top2 概率 ≥ 这个值才写边**；「都不是」也参与排名。调大 = 更少更硬的边 |
| `heads_cos_min` | `0.35` | Q1 候选：活跃链头的最低余弦 |
| `heads_vec_top_k` | `10` | Q1 候选：最多问几个链头 |
| `session_heads_top_k` | `10` | 桥接候选：同会话最近几个链头 |
| `cross_kinds` | `["变更","决定"]` | tier3 跨项目连边的两端类型 |
| `cross_cos_min` | `0.7` | tier3 的余弦门槛 |
| `cross_top_k` | `3` | tier3 最多几条 |
| `session_recent` | `3` | Q2 候选：同会话最近几条 |
| `unclosed_lessons` | `2` | Q2 候选：最多几条未闭环教训 |
| `decision_skeleton` | `5` | Q2 候选：最新几条未被否定的决定 |
| `max_fail_streak` | `3` | 连续几次决策调用失败就中止本轮（服务挂了别空转到天亮） |
| `schedule` | `"off"` | `immediate`=新事件到达后唤醒并排队；`interval`=固定间隔检查；`daily`/`weekly`=按日期时间；`off`=只接受手动/强制运行 |
| `poll_seconds` | `60` | `interval` 模式的轮询间隔；其它模式只作兜底/兼容值 |
| `first_run_hours` | `24` | 库里没有游标时的首次回看窗口 |

## `decision` — 决策模型

| 键 | 默认 | 说明 |
|---|---|---|
| `url` | `http://127.0.0.1:18090` | 决策服务根地址；**空串 = 关闭连边** |
| `path` | `/v1/systemone` | 决策端点（System One / Jev 协议；OpenAI 版是 `/v1/decisions`） |
| `model` | `jev` | 请求体里的模型名（本地服务多忽略；云端要写 `jev-latest` 之类） |
| `timeout` | `900` | 单请求超时（一次完整判断，不是单 token） |
| `think_mode` | `""` | AutoThink 专用；空 = 什么都不发（Instant 模型会拒） |
| `start_script` | `""` | worker 拉起服务用的脚本；空/不存在 = 只告警 |
| `backends` | `()` | **后端 pack 名，按顺序回退**（`a,b` 或列表）。空 = 只用上面的 `url` |
| `packs_dir` | `""` | pack 目录；adapter 默认填 `<hermes_home>/eventmem/backends` |
| `probe_timeout` | `2.0` | 探活超时（一次 GET，不花 token） |

`backends` 的效率契约：**一轮只探活一次**，第一个能应答的 pack 负责整轮；中途失败就中止，
不半路换模型——两个模型的概率分布不同，同一晚的边混起来以后没法重算阈值。
401/403 记 `needs_key`（还没拿到 key，不算故障）；每条边把来源写进 `edges.backend`。

## `dreaming` — 认知整理

Dreaming 使用独立的模型配置，支持 OpenAI Chat Completions、OpenAI Responses 与 Anthropic Messages 三种协议，
也支持保存多个 API 端点并分别为增量/深度整理选择模型；关闭时不会启动增量调度，也不影响原有写入与召回。
旧版单个 `dreaming.llm` 配置仍然兼容。

| 键 | 默认 | 说明 |
|---|---|---|
| `enabled` | `false` | 是否启用 Incremental Dreaming 后台调度 |
| `events_threshold` | `30` | 累计多少条未处理变化触发 |
| `idle_minutes` | `60` | 有未处理变化且空闲多久触发 |
| `max_wait_hours` | `24` | 最早未处理变化最长等待 |
| `llm.protocol` | `"openai-chat"` | 协议：`openai-chat`、`openai-responses` 或 `anthropic` |
| `llm.provider_id` | `""` | 选择 `providers` 中的端点；留空时使用直连字段（兼容旧配置） |
| `llm.base_url` | `""` | 服务根地址（如 `http://127.0.0.1:1234` 或 `https://api.example.com`） |
| `llm.path` | 按协议 | 请求路径；留空时 `openai-chat` 用 `/v1/chat/completions`，`openai-responses` 用 `/v1/responses`，`anthropic` 用 `/v1/messages` |
| `llm.model` | `""` | 模型名 |
| `llm.api_key_env` | `""` | 从环境变量读取 key（推荐；`api_key` 明文不建议写入配置，API 也不会回显） |
| `llm.reasoning_effort` | `""` | 思考强度：留空跟随默认，或 `off` / `low` / `medium` / `high` / `xhigh` / `max`，也可填厂商自定义值 |
| `llm.timeout` | `120.0` | 单次请求超时（秒） |
| `llm.max_model_calls` | `20` | 单次运行模型调用上限 |
| `llm.max_tool_calls` | `30` | 单次运行只读工具调用上限 |
| `llm.temperature` | `0.2` | 采样温度；Chat/Responses 启用思考强度时省略该字段 |
| `llm.context_tokens` | `262144` | 上下文预算（默认 256K）；Deep 单次运行可覆盖 |
| `llm.max_output_tokens` | `32768` | 单次模型输出上限（默认 32K）；OpenAI 协议作为 `max_completion_tokens`/`max_output_tokens` 发送，Anthropic 作为 `max_tokens` 发送；同时计入上下文预算 |
| `llm.extra_body` | `{}` | 附加请求体字段，浅合并进最终 payload；不能覆盖鉴权/请求头字段（`api_key`、`authorization`、`headers` 等） |
| `custom_prompt` | `""` | 追加到 Deep 各阶段系统提示后的补充说明 |
| `providers` | `[]` | 多个 API 端点，每个端点包含 `id`、`name`、`protocol`、`base_url`、`path`、`api_key_env` / `api_key`、`models`、`reasoning_effort`、`context_tokens`、`max_output_tokens`、`timeout`、`temperature`、`extra_body` |
| `deep_llm` | `null` | Deep 独立选择；结构同 `llm`，未设置时沿用 `llm` 的端点/模型 |

`providers[].api_key` 为只写字段：管理 API 只返回 `has_api_key`，不返回明文；留空更新时保留已保存的密钥，
切换 `api_key_env` 时丢弃旧的明文密钥；提交 `clear_api_key: true` 可显式清除已保存的密钥。端点的 `models`
可在设置页通过「获取模型列表」拉取后勾选，或手动添加。Chat 启用思考强度时发送 `max_completion_tokens`，
未启用时发送 `max_tokens`；Responses 的思考项（reasoning）会被忽略，只提取 `output_text`/`text` 与工具调用。
`deep_llm` 可单独指定端点/模型与 `reasoning_effort`；若只覆盖模型而省略端点，会优先匹配拥有该模型的端点。

最小配置示例见 [`examples/dreaming.yaml`](../examples/dreaming.yaml)。`dreaming.llm` 未配置或未启用时相关状态接口仍可用，
增量调度安静跳过；管理 API 写操作在模型不可用时返回 400，不影响普通记忆读写。

## `embedding` — 文本向量编码器

| 键 | 默认 | 说明 |
|---|---|---|
| `backend` | `"onnx"` | `onnx`（本地 ONNX）或 `openai`（OpenAI 兼容 `/v1/embeddings` / llama.cpp `/embedding`） |
| `model` | `""` | ONNX 子目录名（留空自动发现）或 HTTP 请求体里的 `model` 名 |
| `dim` | `512` | 输出向量维度（`≥0`）；**`0` 表示保留模型原生维度不截断** |
| `pooling` | `"auto"` | `auto` / `last` / `mean` / `cls` / `none`；`auto` 优先读取目录 manifest（`embed.json` / `1_Pooling/config.json`），默认回退 `last` |
| `output_name` | `""` | 指定 ONNX 输出张量名；留空时自动选 `sentence_embedding` / `embeddings` / 输出 0 |
| `query_prefix` | `"auto"` | 查询前缀；`auto` 使用目录 manifest 或默认 Qwen3 检索指令，`""` 为无前缀，其它字符串按字面拼接 |
| `doc_prefix` | `""` | 文档侧前缀（写入、项目简介等 `is_query=False` 编码） |
| `normalize` | `true` | 是否做 L2 归一化 |
| `threads` | `4` | ONNX Runtime 线程数（`≥1`） |
| `base_url` | `""` | `backend: openai` 时的服务根地址（必填） |
| `endpoint_path` | `"/v1/embeddings"` | `backend: openai` 时的路径（llama.cpp 也可填 `/embedding`） |
| `api_key` | `""` | HTTP 编码服务的 API key（建议优先用 `api_key_env`） |
| `api_key_env` | `""` | 读取 API key 的环境变量名 |
| `timeout` | `30.0` | HTTP 请求超时（秒，`> 0`） |
| `send_dimensions` | `false` | 是否在请求体里附带 `"dimensions"`（仅当 `dim > 0` 且为 `true` 时发送） |
| `send_project_context` | `false` | 仅对 HTTP 编码器（`backend: openai`）生效：是否把活跃项目的 `context.md` 全文发往 embedding 服务参与项目路由；默认 `false`（保持本地，仅保留本地词法加分） |

更换向量模型或切换 `dim`（例如从 `512` 改为原生 `dim: 0`）后，请执行 `reembed` 重算全库向量：

```bash
python3 adapters/hermes/run.py models reembed
# 或向运行中的 daemon 发送：POST /api/embed/reembed
```

## `recall` — 召回与渲染

| 键 | 默认 | 说明 |
|---|---|---|
| `user_preferences_chars` | `3000` | `user-preferences.md` 的写入和注入上限（字符） |
| `budget_tokens` | `600` | 动态事件命中段的注入预算（估算 token） |
| `skeleton_budget` | `850` | 已废弃（no-op，项目骨架已由 `summary.md` + `context.md` 取代） |
| `project_context_chars` | `4000` | 项目基本信息 `context.md` 的注入上限（字符，只控制注入，不限制原文编辑） |
| `skeleton_max` | `5` | 已废弃（no-op，为兼容旧配置保留） |
| `top_k` | `20` | 融合前每一路取多少 |
| `max_items` | `12` | 一块最多渲染几条正文 |
| `min_score` | `0.62` | 向量命中的余弦下限 |
| `top1_margin` | `0.05` | 相对 Top-1 截断窗口（`sim >= max(min_score, top1 - top1_margin)`）；`0` 关闭，时间查询自动关闭 |
| `rrf_k` | `60` | RRF 的 k |
| `rrf_vec_weight` | `1.0` | RRF 向量路权重（0–1） |
| `rrf_fts_weight` | `0.0` | RRF 字面 FTS 路权重（0–1）；默认纯向量，编码器不可用时自动退回纯 FTS |
| `recency_rank_half_life` | `80.0` | 项目内事件序号衰减半衰期（仅作用于 决定/教训 以外的事件；`0` 关闭） |
| `recency_rank_floor` | `0.70` | 项目内事件序号衰减下限（`(0, 1]`；`1.0` 关闭） |
| `chain_max_depth` | `1` | 命中后沿 改变/否定 链展开几跳 |
| `repeat_max` | `8` | 同会话重复条目最多合成几个 `#id` 指针 |
| `neighbour_rels` | `["改变","否定","因为"]` | `mem_neighbors` 默认跟哪几种关系 |
| `neighbour_cap` | `30` | 一次导航最多渲染几条 |
| `neighbour_depth_max` | `3` | `depth` 的上限 |
| `project_hint_limit` | `5` | 每回合最多给几个项目候选 |
| `project_suggest_min_score` | `0.45` | 自动推荐项目上下文的最低综合得分（0–1） |
| `project_suggest_margin` | `0.06` | 自动推荐时首名相对有效第二名的最小分差（0–1） |
| `project_centroid_recent` | `60` | 计算项目质心时最多取最近多少条带向量事件（≥1） |
| `project_centroid_half_life_days` | `14.0` | 项目质心指数衰减半衰期（天，> 0）：以项目内最新事件为原点，两周前的事件权重 0.5 |
| `head_resolve` | `true` | 命中被取代的旧事件时，是否沿 `改变` 追到同一条取值的最新值 |
| `head_max_hops` | `3` | 追「当前值」最多几跳；还有后继就走不完 → 不宣称当前 |
| `head_min_cos` | `0.72` | 每跳要求 cos ≥ 这个值（同一个东西换了值）；不够就停 |

DSH 与 Hermes 的记忆后台可在「设置」页保存这四项到 daemon 所用的 `eventmem/settings.yaml`。
两个 token 预算最小为 100，两个字符预算最小为 1。字符预算按换行规范化、去掉首尾空白后的正文计算，
不计注入标题。偏好超限时整个写入拒绝，旧文件不变；主会话可用 `front_update` 读取原文后，压缩或删改再提交。
调低已有文件的预算不会改写文件，只会限制注入；Hermes 已缓存的 system 前缀到新会话才会更新。
动态召回、项目详情和偏好写入校验在后续请求使用新配置。已有 Hermes 宿主配置覆盖仍优先；DSH 旧的 `budgetTokens`（若显式设置）只能降低动态召回上限。

## 看当前生效值

```bash
# 宿主侧（有一份 config 就够）
~/.hermes/hermes-agent/.venv/bin/python ~/eventmem/adapters/hermes/run.py worker --print-settings

# 指定另一个 home / profile
... run.py worker --print-settings --hermes-home ~/.hermes/profiles/work
```

输出是一行 JSON，包含两个 policy 的全部字段——排「为什么这次没写边」时先看它。

## 三层配置文件（GUI 写的是中间那层）

| 文件 | 归谁 | 谁写 |
|---|---|---|
| 代码里的默认值（`core/eventmem_core/settings.py`） | eventmem | — |
| `~/.hermes/eventmem/settings.yaml` | eventmem | **GUI**、手写、`curl POST /api/config` |
| `~/.hermes/config.yaml` 的 `plugins.entries.eventmem.settings` | Hermes | 宿主配置 |

后面的层覆盖前面的层；**第三层（宿主）最后说话**，所以在 GUI 里改了没反应，先看
`plugins.entries.eventmem.settings` 是不是也写了同一个键。

`settings.yaml` 的规矩：

- 写之前严格校验，坏值回 400，**磁盘不动**；
- 传 `null` 删掉某项覆盖（回到默认）；
- daemon 写完后立刻重读，`poll_seconds` 也是每轮重读，不用重启。

```bash
# 不用开浏览器也能改（GUI 调的就是这条）
curl -s -X POST -H 'Content-Type: application/json' \
     -d '{"edges":{"heads_vec_top_k":8}}' http://127.0.0.1:9123/api/config
```
