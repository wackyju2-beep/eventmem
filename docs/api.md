# 数据面：把同一个库开放给另一个宿主

eventmem 的默认形态是**一台机器**：宿主进程直接 `import eventmem_core`，`events.db` 是本地文件。
当第二个宿主跑在另一台机器上（Windows 上的 dsh、容器、树莓派），它没法直接读这个文件——
SQLite/WAL 不能放网络盘，文件锁在网络文件系统上不可靠，会静默损坏。

所以 daemon 额外挂了**一层很薄的数据面**：`EventMem` 的 REST 镜像。库文件永远只在本机，
另一台机器上的宿主通过 HTTP 读写同一份记忆。

```
   Windows (dsh)                     小主机 (daemon)
   ┌────────────┐   ssh -L 9123   ┌──────────────────────────┐
   │ adapter    │────────────────▶│ eventmem daemon :9123    │
   │ (HTTP)     │  127.0.0.1       │  /api/mem/* → EventMem   │
   └────────────┘                  │            → events.db   │
                                   └──────────────────────────┘
```

## 绑定与鉴权

- daemon 默认绑定 `127.0.0.1`。它可以要求 bearer token：`--token`、`--token-file` 或环境变量
  `EVENTMEM_DAEMON_TOKEN` / `EVENTMEM_DAEMON_TOKEN_FILE`。设置后，除 `GET /api/health` 外的所有
  `/api/*` 路由都需要 `Authorization: Bearer <token>`；未授权的 health 只返回身份字段，不含
  `db`、`pid` 或后端名。
- **非回环地址且没有 token 时 daemon 拒绝启动**。这比打印一条容易被忽略的警告更可靠。
- 没有 token 的回环 daemon 仍是本地信任边界：能访问该端口的本地进程都能读写数据库。共享机器上
  请启用 token；跨机访问建议走 SSH 隧道：
  `ssh -N -L 9123:127.0.0.1:9123 host`，远端把 `http://127.0.0.1:9123` 当本地用。
- 所有 POST 都检查 `Origin`：浏览器从其他站点发起的跨源写请求返回 403。服务端到服务端的代理
  （Hermes/DSH 的控制台代理）不带 `Origin`，不受影响。
- 不要为了"方便"把 daemon 绑到 `0.0.0.0`：管理面（`/api/config`、`/api/install`、`/api/logs`）
  和数据面在同一个端口上，等于把整台机器的事件库和配置一起开放出去。真要对外，自己加反向代理 + 鉴权。

## 身份：`GET /api/health`

```json
{"status": "ok", "service": "eventmem-daemon", "api": 1, "schema": 17,
 "instance_id": "…", "db_id": "0123456789abcdef", "uptime": 42.0,
 "auth": "none", "capabilities": {"embedding": false, "decision": true},
 "pid": 1234, "db": "…/events.db", "packs_dir": "…", "backends": ["local-judge"],
 "paused": false}
```

- `service` + `api` 是协议身份；`db_id` 是数据库**位置**的稳定哈希（不是内容哈希）。适配器会拒绝
  不是 `eventmem-daemon`、API 版本不是 `1`、或 `db_id` 不匹配预期值的端点——"HTTP 200 + 任意
  JSON" 不再算可用。
- `auth: "token"` 表示该 daemon 要求 token。未授权的 health 仍返回身份字段，但不含路径/PID。
- `capabilities` 只做廉价探测：`embedding` 表示模型文件与运行时齐备（或配置的 HTTP 编码后端可用），`decision` 表示配置了判定
  后端或 `decision.url`。两者都是可选能力，不影响基础存储与 FTS 召回。
- `embedding` 字段报告向量空间兼容性诊断：`{"status": "ok" | "mismatch", "detail": "..."}`。当库内已有向量的维度或签名与当前编码器不一致时，状态为 `"mismatch"`，且写入新事件时会跳过不兼容向量直到完成重嵌。

### `GET /api/models` — 已装模型、后端与向量诊断

返回已安装的 `llama.cpp`、GGUF、`backends`、`presets` 以及 `embedding` 状态。`embedding` 在原有 `ready`/`dir`/`files`/`reason` 基础上附带 `status`（`"ok"` 或 `"mismatch"`）与 `detail` 诊断信息。

### `POST /api/embed/reembed` — 后台全库向量重嵌

在后台任务中按当前 `embedding` 配置重新编码库内所有事件（使用与 `add_event` 一致的 `[project] kind text` 载荷、`is_query=False`），批量写回 `events.vec` 并更新 `meta.embed_signature` / `meta.embed_dim`，最后清空召回缓存并预热项目简介向量。

- 成功受理返回 `202` 与 `{"job": {...}}`，进度通过 `GET /api/job` 轮询；已有任务运行时返回 `409`。
- 若编码器不可用或首条编码失败，任务立即中止且不会破坏库中原有向量。

## 端点

都是 JSON；错误一律 `4xx` + `{"error": "..."}`，不会 500（值错误是调用方的问题）。

### `POST /api/mem/events` — 写一条事件

```json
{"kind": "结果", "text": "……", "user_cue": "用户本轮诉求（可选）", "project": "小主机", "session": "dsh:…",
 "agent": "dsh", "extra_projects": ["eventmem"], "path": "/abs/file",
 "artifact": "原始输出", "artifact_kind": "日志"}
```

```json
{"ok": true, "id": 485, "agent": "dsh"}
```

- `kind` 与 `text` 必填；`kind` 必须是 `决定/尝试/结果/变更/教训`。
- `project` 是**封闭词表**：未知名字返回 400（`UnknownProject`），不会自动新建。
- `agent` 是**调用方的身份**，必须自己带上；不传就是 NULL（等同于 v11 之前的老事件，事后无法分辨）。
- 一次一条。批量、脱敏和项目黏性由 **adapter** 处理；事件写完后可通过链接端点写边。

### `POST /api/mem/links` — 写一条模型指定关系

```json
{"src": 486, "dst": 485, "rel": "因为", "conf": 0.8}
```

`src`、`dst` 为已存在的正整数事件 ID，`src` 须严格晚于 `dst`；`rel` 为五种关系之一，
`conf` 为 0–1 的有限数，省略默认为 1。成功返回 `{"ok": true}`，记录 `decided_by=llm_batch`；
非法或不存在的事件返回 4xx。批内 `index` 由 adapter 先解析成事件 ID。

### `GET /api/mem/events/<id>` — 一条事件 + 原文

返回 `EventMem.expand()` 的形状：`{id, date, kind, text, project, artifact, note?, path?, agent?}`。
没有这条事件 → 404。

### `POST /api/mem/events/<id>/forget` — 忘记一条

`{"id": 485, "removed": true}`。删除和墓碑规则与本地写入一致。

### `POST /api/mem/neighbors` — 看一条事件周围

```json
{"event_id": 485, "rels": ["改变", "否定"], "depth": 1}
```

`rels` 省略 = 默认只跟 `改变/否定/因为`；`depth` 上限 3。返回渲染好的文本块
（`{"event_id", "context", "found"}`），格式与工具里 `mem_neighbors` 的输出一致。

### `POST /api/mem/recall` — 召回

```json
{"query": "上次那个盘怎么选的", "session": "dsh:abc", "budget_tokens": 600}
```

```json
{"block": "[eventmem] 需要原文用 expand(#id)\n…", "hint": "[eventmem] 可用项目：…",
 "project_context": "[eventmem] 当前项目：小主机\n…", "context_project": "小主机",
 "context_bound": true, "count": 3, "stateless": false}
```

- `block` 是渲染好的召回块（骨架段 + 命中段，行首 `#id`）；`hint` 是项目候选那一行，**分开放**，
  由宿主决定拼在块尾还是别处（Hermes 是拼块尾）。候选按项目名称、项目简介 `summary.md`、
  项目基本信息 `context.md`（整篇单向量）和最近 `project_centroid_recent` 条历史事件的
  **指数衰减质心**的相似度分别以 12%、15%、18%、55% 加权（不可用的分量不参与，并对剩余权重
  重新归一化），再加上显式项目名匹配加分（`0.35`，有向量时总分上限 `1.0`；无向量但字面命中时
  `score = 0.35`，否则 `-2.0`）与 `context.md` 跨项目专有词加分（≤ `0.18`）。编码器不可用且
  无字面命中时退回按项目活跃度排序。
- `project_context` 是绑定项目的前置信息；若未绑定，只有首名候选满足「得分 ≥ `project_suggest_min_score`
  （默认 `0.45`）且领先有效第二名 ≥ `project_suggest_margin`（默认 `0.06`）」或「首名唯一字面命中
  （其余项目 `lexical == 0`）」时才提供其候选项目信息，按活跃度回退本身不会选定项目。
  项目上下文不可用时也可能为空字符串。
- `context_project` 是本轮选用的项目名：优先使用会话绑定项目，否则使用符合条件的首名语义候选；
  没有绑定项目和符合条件的候选时为 `""`。
- `context_bound` 表示会话是否已绑定项目。为 `true` 时 `context_project` 是绑定项目；为 `false`
  时它可能是本轮候选，也可能为空。选用候选只提供本轮上下文，**不会因此绑定会话**。
- 请求的 `budget_tokens` 只能降低配置中的动态召回上限，不影响项目骨架的独立预算。
- `session` 决定「这一轮已经给过什么」的去重状态：同一 session 第二次调用只给 `#id 同上文` 指针。
  新建会话、压缩、撤销时带 `"reset": true` 清掉它。daemon 按 LRU 保留最近 64 个会话。
- 不传 `session` = 无状态（每次都完整给，`stateless: true`）——适合一次性脚本，不适合对话。
- 时间查询（v0.6.5，均可选；不传 = 老行为）：`after` / `before` 是闭区间过滤，接受
  `YYYY-MM-DD` 或 Unix 秒，日期按本地时区解释、`before` 含当天 `23:59:59`；
  `around` 是「某天附近」的近邻检索（日期取当天 `12:00`），`window_days`（默认 `7`，必须 `> 0`）
  是衰减尺度：先在扩大到 ≥40 条的候选池里按向量 + FTS5 相关性初筛，再用
  `time_score = 1/(1+(Δt/τ)²)` 与相关性做归一化融合排序（相关性占主导）。
  `include_stale: true` 跳过失效降权、也不做 `[当前]` 替换，让旧决定/历史原因按原始相关度排序
  （失效标记仍如实标注）。
- 时间参数非法（格式错误、`window_days ≤ 0`、`after > before`、`include_stale` 非布尔）
  返回 `400` 与 `{"error": "…"}`，不静默忽略。

### `GET /api/mem/front/preferences` / `POST /api/mem/front/preferences`

GET 返回 Markdown 原文 `text`、更新时间 `updated_ts`、正文字符数 `chars` 与当前上限 `limit_chars`。
POST 提交 `{ "text": "完整新原文", "expected": "此前读取的完整原文" }`；原文变化返回 409，超限返回
400 及 `{ "error": "…", "chars": 3001, "limit_chars": 3000 }`，两种失败都不覆盖文件。

### `POST /api/mem/front/project` — 读取或 CAS 更新项目原文

`{"project": "小主机"}` 返回该项目的 `summary`、`context` 原文和对应的 `summary_ts`、
`context_ts`。写入时提交 `summary` 与 `expected_summary`，或 `context` 与 `expected_context`；
也可同时提交两组。原文不符返回 409 和包含当前文件的 `current`，不覆盖；未知项目返回 404。

### `GET /api/mem/projects` / `POST /api/mem/projects`

```json
{"projects": [{"id": 1, "name": "小主机", "status": "active", "event_count": 378}]}
```

`POST {"name": "新项目"}` 是项目**唯一**的出生方式，返回 `{"project": {...}}`；同名已存在时返回已有的。

### `POST /api/mem/projects/rank` — 按本回合相关度排序项目

```json
{"query": "小主机系统盘扩容", "limit": 5}
```

```json
{
  "projects": [
    {"name": "小主机", "summary": "家用服务器改造", "score": 0.95, "lexical": 0.35, "count": 12}
  ]
}
```

- `query` 必填（空白返回 `400`）；`limit` 默认 `5`，上限 `10`（自动钳位到 `1..10`）。
- 仅对活跃项目排序；使用 `settings.recall` 中的 `project_centroid_recent`（默认最近 60 条向量事件）
  与 `project_centroid_half_life_days`（默认 14 天，以项目内最新事件为原点的指数衰减）计算质心，
  结合名称/简介/基本信息向量和显式字面匹配（长度 ≥ 2，忽略大小写；非 ASCII 按子串、ASCII 按词边界）
  排序并返回 `name`、`summary`、`score`、`lexical`、`count`。

### `POST /api/mem/session/project` — 会话的项目粘性

```json
{"session": "dsh:s1"}                          → {"session": "dsh:s1", "project": "小主机"}
{"session": "dsh:s1", "project": "小主机"}      → {"ok": true, "session": "dsh:s1", "project": "小主机"}
{"session": "dsh:s1", "project": null}         → 清掉（"" / "unfiled" 同义）
```

不带 `project` 是读，带了是写；没记过的会话读回来是 `""`。未知项目名 400。
粘性存在 `session_project` 表里，宿主进程重启后还在——adapter 靠它把
「一个会话 = 一个项目」做实（Hermes 侧一直用同一张表，dsh 侧现在也走数据面）。

## 图谱（可视化 + 人工校正）

图不是召回：它要**整张**事件表和边表，写的是少数几行人工修改。所以它在数据面里单独一组路由，
仍然只用 GET/POST（daemon 的 HTTP 层没有 PATCH/DELETE），动作写在路径里。

### `GET /api/mem/graph`

```json
{"ok": true, "db": "…/events.db", "generated_at": 1794660000.1,
 "events": [{"id": 1, "ts": …, "kind": "结果", "text": "…", "project": "小主机",
             "project_id": 1, "session": "…", "edited_ts": null}],
 "edges":  [{"src": 2, "dst": 1, "rel": "因为", "conf": 0.8, "decided_by": "jev",
             "cross": 0, "probs": {"…": 0.9}, "edited_ts": null}],
 "pairs":  [{"src": 2, "dst": 1, "axis_probs": {…}, "detail_probs": {…},
             "axis_label": "因为", "detail_label": null, "ts": …}],
 "positions": [{"id": 1, "x": 1.5, "y": -0.5, "z": 2}],
 "projects": [{"id": 1, "name": "小主机", "status": "active"}],
 "sessions": [{"id": "…", "count": 12, "first": …, "last": …}],
 "kinds": ["决定", "尝试", "结果", "变更", "教训"],
 "rels": ["改变", "否定", "重复", "因为", "细化"],
 "vectors": {"events": 512, "dim": 512}}
```

`pairs` 取最近 4000 条（`pair_evals` 是最先该截断的一项）；`positions` 是拖过的原子坐标。

### `POST /api/mem/graph/semantic`

`{"q": "描述", "top": 16, "min_score": 0.3}` → `{"hits": [{"id": 12, "score": 0.71}], "scanned": 512,
"skipped": 0, "dim": 512}`。查询走和召回同一个编码器（`is_query=True`），存的向量是单位向量，
所以点积就是余弦。编码器不可用时回 **503**，不是空结果。

### `POST /api/mem/graph/event` — 改一条

`{"id": 12, "text": "新正文", "user_cue": "可选用户提问摘要", "kind": "结果", "project": "小主机"}`，四个字段**出现即改**
（`project: null` = 未归类）。正文 ≤500 字，`kind` 必须在五种里，项目必须已存在（不会被凭空创建）。
返回：

```json
{"ok": true, "id": 12, "vector": "updated", "dim": 512, "note": "",
 "cross": 0, "reseat": 1794660000.0}
```

- 改正文/项目会**重算向量**（payload 同写入：`[项目] 类型 正文`）；编码器缺失时 `vector: "skipped"`
  且 `note` 说明原因，正文照样落下。
- 改项目会同时改 `event_projects` 的主项目行、重算相关边的 `edges.cross`（`cross` = 改了几条）。
- 改项目/类型会给下一轮连边留一个 **reseat 标记**（`reseat` = 起始时间戳）：候选要重选，
  但已经判过的对不再问，**已有的边一条不删**。

### `POST /api/mem/graph/events` — 批量

`{"ids": [1,2,3], "project": "小主机", "kind": "教训"}`，至少给一个字段；一次最多 500 条。
返回 `{"updated": 3, "missing": [], "vector": {"updated": 3, "skipped": 0, "note": ""},
"cross": 0, "reseat": …}`。不存在的 id 进 `missing`，不会新建事件。

### `POST /api/mem/graph/edge` / `POST /api/mem/graph/edge/delete`

`{"src": 2, "dst": 1, "rel": "改变", "old_rel": "因为", "conf": 0.9}` 写或改一条人工关系
（`decided_by='human'`，打 `edited_ts`）；`old_rel` 存在时先删旧关系并记进 `edge_deletions`。
删除用 `{"src": 2, "dst": 1, "rel": "改变"}` → `{"deleted": 1}`。两条都会顺带算好 `cross`。

### `POST /api/mem/graph/positions` / `…/positions/clear`

`{"positions": [{"id": 12, "x": 1.5, "y": -0.5, "z": 2}]}`（最多 500 条，坐标必须有限）→
`{"saved": 1}`；`/positions/clear` → `{"cleared": 25}`。存的是「人把原子拖到了哪」，
没有这张表图谱照样能画（回到确定性格子），有它刷新之后才不会弹回去。

## Dreaming（认知整理）

沿用现有鉴权（`Authorization: Bearer <token>`）和 `{"error": "..."}` 错误格式。
Dreaming 使用独立的模型配置（`dreaming.llm`，可选 `dreaming.providers` 多端点与 `dreaming.deep_llm` 独立选择）；
支持 `openai-chat`、`openai-responses` 与 `anthropic` 协议。模型不可用或未启用时相关写入接口返回 400，
增量调度安静跳过，不影响普通写入与召回。

### 模型与连接管理

- `POST /api/dream/models`：拉取所选端点的可用模型 ID。Body 可以是
  `{"provider_id": "..."}`（复用已保存端点与密钥），也可以是表单草稿
  `{"protocol", "base_url", "path", "api_key", "api_key_env", "timeout", "temperature", "extra_body"}`；返回
  `{"ok": true, "models": ["..."], "protocol": "...", "provider_id": "...", "count": 1}`。由服务端请求远端
  `/v1/models`（Anthropic 同样支持 `/v1/models`）；凭据只在服务端使用，响应不含密钥。草稿也接受
  `clear_api_key: true` 以显式丢弃已保存的密钥。
- `POST /api/dream/probe`：轻量连通性测试。Body 同上并接受 `model` 与 `reasoning_effort`；
  返回 `{"ok": true, "protocol": "...", "model": "...", "latency_ms": 123, "endpoint": "..."}`，
  失败时返回清晰错误与延迟信息。探测请求的 `max_tokens`/`max_completion_tokens` 为 256。

`provider_id` 与表单草稿可以同时传入（如测试尚未保存的改动），此时表单字段覆盖已保存端点；已保存的密钥在
更新时留空即保持不变。模型列表与探测结果不会回显 `api_key`、环境变量或认证头。

### 增量状态与认知条目

- `GET /api/dream/status` → `{"enabled", "llm_configured", "scopes": [{"scope", "cursor",
  "pending_since", "last_run_ts", "pending_changes", "oldest_change_ts", "latest_change_ts",
  "due", "pending_claims", "candidate_claims", "proposed_claims"}]}`。
- `GET /api/dream/claims?status=pending&project=alpha&file=context.md&limit=200` →
  `{"claims": [...]}`；支持 `status` 或 `statuses`（逗号分隔多个状态）、`scope`、`project`、`file`。
- `GET /api/dream/claims/<id>` → 条目详情（当前文本、指纹、`versions`、`evidence`、`changes`）。
  可能包含 `conversation`（对话过程）；没有时前端可按 `last_run_id` 读取对应 run 的 `conversation`。
- `POST /api/dream/claims/<id>/confirm`，body `{"version": 当前版本}`（兼容 `base_version`）→ 将 `pending`
  置为 `human_confirmed`；`candidate` 提升为 `human_confirmed` 并写入 Markdown；`proposed` 仅允许无替代的
  `RETIRE` 待确认提案。版本已变化时返回 **409** 与最新版本/差异，不覆盖新内容。
- `POST /api/dream/claims/<id>/restore`，body `{"version": 可选}` → 恢复指定/最近确认版本。
- `POST /api/dream/claims/<id>/reject`，body `{"version": 当前版本, "reason": 可选}` → 将 `pending` /
  `candidate` / `proposed` 标为 `rejected` 并移出待审队列；版本已变化时返回 **409**（`details.version` 为最新版本）。
- `POST /api/dream/claims/<id>/revise`，body `{"version": 当前版本, "question": "修改意见"}` → 让模型基于历史
  对话与证据重改这一条待审记忆。增量条目走保存的上下文续改，深度条目复用对应 run 的 follow-up 历史；返回
  `{"ok": true, "claim": {...}, "conversation": [...], "reply": "...", "run_id": ...}`，修订后的提案/条目回到待审状态。
- `POST /api/dream/incremental`，body `{}` → 立即排队并等待一次增量整理；有变更时同步返回
  `{"ok": true, "runs": [...]}`，无变更返回 `{"ok": true, "skipped": "no-changes", "runs": []}`，已有整理在跑时返回 **409**。

### Deep Dreaming

- `POST /api/dream/estimate`（或 `GET /api/dream/estimate`）body：
  `{"current_project", "project", "mode": "all|range|since_last", "after_ts", "before_ts",
  "custom_prompt", "max_model_calls", "max_tool_calls", "context_tokens", "max_output_tokens",
  "project_read", "allow_global_prefs", "cross_project_read", "provider_id", "model", "reasoning_effort"}`
  → 事件数、按项目分布、token/批次/调用估算与可用性。`provider_id`/`model`/`reasoning_effort` 仅覆盖本次运行，
  不修改全局设置。
- `POST /api/dream/runs`，body 同 estimate 范围字段 → 同步执行 Deep 运行并返回最终 run（Stage A 分窗发现、
  Stage B 核验与提案）。产物分 `findings`、`verifications`、`conflicts`、`proposals`（含 diff/基线指纹/证据）、
  `followups`、`revision`、`baseline_fp`、`applied`/`rejected` 计数等。
- `GET /api/dream/runs?limit=50` → `{"runs": [...]}`；`GET /api/dream/runs/<id>` → run 详情。
  run 详情与条目详情附带脱敏后的 `conversation`（system/user/assistant 消息、可选 reasoning 与工具调用）。
- `POST /api/dream/runs/<id>/cancel` → 请求取消暂停中的运行。
- `POST /api/dream/runs/<id>/resume`，body 可覆盖 `max_model_calls`/`max_tool_calls` →
  从暂停处继续（已花预算按 run 累计）。
- `POST /api/dream/runs/<id>/followup`，body `{"revision", "question"}` → 基于当前修订和文件基线生成新修订；
  旧修订的 `open` 提案保持历史但不再可应用。
- `POST /api/dream/runs/<id>/apply`，body
  `{"revision", "idempotency_key", "decisions": [{"claim_id", "action": "accept|reject|edit", "text"?}]}`
  → 批量应用/拒绝/按编辑文本应用提案，返回 `{"ok", "applied": [...], "rejected": [...], "results": [...]}`。
  相同 `idempotency_key` 返回原结果；基线/版本/指纹冲突返回 **409**，body 含 `error`、`conflict`、
  `claim_baseline`、`latest_diff` 等详情，且不覆盖新版本/外部编辑。
- `POST /api/dream/runs/<id>/rollback`，body `{"idempotency_key"}` → 回滚该轮通过显式编辑/接受产生的写入。

### 写意图、崩溃恢复与遗忘一致性

- 受管 Markdown 的写入（Incremental、Deep apply、rollback 与事件遗忘）先在同一 SQLite 事务中记录
  `dream_write_intents`（文件 before/after 指纹与元数据操作），再以 CAS 替换文件并提交数据库；
  失败时恢复原文件并标记冲突。daemon 启动和写操作前会重放 `pending` 意图：文件指纹仍与
  before 一致则重放，已是 after 则补齐提交，两者都不是则标记 `conflict` 而不覆盖外部编辑。
- `POST /api/mem/events/<id>/forget` 在启用前置记忆时会级联清理由该事件派生的 Dreaming 内容：
  删除对应 Markdown 行/摘要片段，去掉仅指向该事件的证据；证据归零的条目、版本、提案与变更记录一并删除，
  仍有其他证据的条目保留但去掉该事件证据；事件原文与派生条目中的禁用文本还会从变更日志、运行详情与
  提案历史中替换为 `[forgotten]`。遗忘不会因为后续增量或 Deep 回退而复活已删除内容。
- 写入冲突、游标处理失败、模型超时/非法响应或工具失败都会回滚整次受管写入且**不推进**增量游标；
  零修改（空操作数组）属于成功运行，可以推进游标。`idempotency_key` 与版本/指纹校验同样保护
  重复 apply/rollback 请求，重复执行返回原结果而不重复写入。

### 安全边界

- Dreaming 探索工具为只读，并固定绑定当前运行的作用域：只能读取当前项目/允许的全局条目与事件，
  跨项目读取需显式配置；工具调用受单次运行预算（默认 20 次模型调用、30 次工具调用）和输出大小上限约束。
- 配置读取、运行详情、提案详情与日志会移除 API key、Authorization 等凭据字段并脱敏
  `Bearer`/`sk-` 形式的字符串；不会在错误或运行记录中返回系统提示词或无关项目的私有全文。
- 管理 API 沿用现有 Bearer 鉴权与 `Origin` 校验；项目范围由服务端强制校验，不信任模型输出的目标。

### 增量与人工确认边界

- 增量只做无损整理（ADD/REINFORCE/REFINE/SUPERSEDE 等），`RETIRE` 转待确认提案，不静默删除；
  受管 Markdown 保持纯文本，不写入内部 ID 或审核标记。
- Deep 自动应用仅限目标范围允许、高置信且有独立核验证据的条目；修改现有已确认条目、删除、合并、拆分
  及偏好需人工审阅的提案进入 pending review 队列，确认后才会写入 Markdown。

## 它**不**做什么

- 远端 adapter 不负责启动后台连边。每个数据库只运行一个 daemon/worker；Windows 缺少 `fcntl` 时单实例锁不生效，不能依赖它阻止重复启动。
- 不做校验以外的任何加工：脱敏、长度限制、批量上限、会话项目黏性都在 adapter。
- 不给你 SQL。要 SQL 就说明这件事应该进 core（提 PR），而不是让每个 adapter 各写一套查询。

## 用起来的最小脚本

```bash
# 本机（或隧道另一头）
curl -s http://127.0.0.1:9123/api/mem/projects
curl -s -X POST http://127.0.0.1:9123/api/mem/events -H 'Content-Type: application/json' \
     -d '{"kind":"结果","text":"数据面写的第一条","project":"小主机","agent":"dsh","session":"dsh:s1"}'
curl -s -X POST http://127.0.0.1:9123/api/mem/recall -H 'Content-Type: application/json' \
     -d '{"query":"数据面","session":"dsh:s1"}'
```
