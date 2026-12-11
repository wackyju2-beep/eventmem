# LoCoMo 检索 / 判边消融

用 LoCoMo 官方 `observation` 原子事实离线评测 eventmem 的召回链路：0.6B 向量、FTS5、
4B 关系边与召回预算各贡献多少，并把「融合排序」和「最终进块」两层分开看。
**不修改** `core/`、`adapters/`，也不影响 `benchmarks/run.py` 的 CI 流程。

## 数据

```bash
mkdir -p benchmarks/locomo/data
curl -L https://raw.githubusercontent.com/snap-research/locomo/main/data/locomo10.json \
  -o benchmarks/locomo/data/locomo10.json
```

`data/`、`cache/`、`results/` 已在根 `.gitignore` 中忽略。

## 运行

0.6B encoder 需要 onnxruntime + tokenizers；建议直接用 eventmem daemon 的 venv：

```bash
PY=~/.hermes/installs/1d0cfabb786aaee1/environments/39d19d86140e4670982e06917e52491a/venv/bin/python
$PY benchmarks/locomo/run.py --samples 2 --skip-edges   # 只跑检索，冒烟
$PY benchmarks/locomo/run.py --samples 2                # 加上 4B 判边，跑满 A–F + D2
$PY benchmarks/locomo/run.py                            # 全量 10 段
$PY benchmarks/locomo/run.py --plan-sweep               # 只读阈值扫描（默认 conv-26）
```

常用参数：

| 参数 | 作用 |
| --- | --- |
| `--samples N` | 只取前 N 个 `sample_id`（0 = 全部 10 个） |
| `--skip-edges` | 跳过 4B 判边，自动不跑 E/F 组 |
| `--rebuild` | 强制重建每个 `<sample_id>.db`（会丢弃其中的边） |
| `--out PATH` | 主报告路径（默认 `results/report.json`） |
| `--plan-sweep` | 只读扫描 `heads_cos_min` 的候选对数量，不调 4B、不写库 |
| `--sweep-sample ID` | `--plan-sweep` 的样本，默认 `conv-26` |
| `--models-root PATH` | 覆盖 0.6B ONNX 模型目录 |
| `--settings PATH` | 在宿主 eventmem 配置上叠加 YAML |
| `--decision-url URL` | 4B 后端地址（与 `--decision-pack` 二选一） |
| `--decision-pack a,b` | 按顺序覆盖判边后端包 |

首次运行会按 session 写入 `cache/<sample_id>.db`，同目录的
`<sample_id>.meta.json` 保存 `event_id -> {dia_id, session_num, speaker, text}`。
缓存有效时直接复用；`--rebuild` 才重建，数据文件哈希变化也会自动重建。

脚本在进程内固定 `EVENTMEM_LANG=en`。`CoreSettings.language="en"` 本身不会驱动
`eventmem_core.i18n`（它先读环境变量），只设 settings 会得到中文的失效标记和
中文 nightly prompt，导致 E/F 的 `superseded by` / `negated by` / `current` 统计失效。

4B 判边默认读取本机 eventmem 配置（`~/.hermes/eventmem/settings.yaml` 及其
`decision` 配置），跑 `mem.build_edges(since_ts=0.0, client=...)`，把边和
`pair_evals` 写进同一个 `.db`。边是持久化的：可以先 `--skip-edges` 跑纯检索，
之后去掉该参数再跑一次，E/F 会直接使用已有判边结果，只对未判过的 pair 补判。

## 消融组

| 组 | 向量 | FTS | 边 | budget / max_items | top_k |
| --- | --- | --- | --- | --- | --- |
| A `fts_only` | 关 | 开 | 关 | 600 / 12 | 20 |
| B `vec_only` | 开 | 关 | 关 | 600 / 12 | 20 |
| C `hybrid_default` | 开 | 开 | 关 | 600 / 12 | 20 |
| D `hybrid_wide` | 开 | 开 | 关 | 2000 / 24 | 20 |
| D2 `hybrid_topk40` | 开 | 开 | 关 | 2000 / 24 | 40 |
| E `full_default` | 开 | 开 | 开 | 600 / 12 | 20 |
| F `full_wide` | 开 | 开 | 开 | 2000 / 24 | 20 |

B 组在评测进程内用只读代理 store 让 `fts_search` 返回空；C/D/D2 组同样代理掉
`chain` / `edges_into` / `inbound_degree` / `resolve_head`。不改 core 代码。
所有组都用 `mem.recall(question, state=None, ...)`，即无跨轮状态。

## 指标与归因

主报告 `results/report.json` 中每组有 `metrics.all` 与 `metrics.reachable` 两套分项，
每套都按 Overall、Category 1–4、Category 5（对抗题，单独列，不进 Overall）拆分。

**原始排序层（Fuse 层）**，直接取 `recall._fuse()` 返回顺序：

- Evidence：`Fuse@5`、`Fuse@10`、`Fuse@20`、`Fuse-MRR`；
- Session：`S-Fuse@10`。

**最终进块层（In-Block 层）**，对 `mem.recall()` 的**完整召回块**统计（不再截前 5/10 行）：

- `InBlock-Hit`：至少 1 条 evidence `dia_id` 进块；
- `InBlock-Full`：该题**库中实际存在的 evidence** 全部进块；
- `S-InBlock-Hit`：至少 1 个 evidence session 进块；
- `AvgN`、`AvgTok`：完整块的平均条数与估算 token。

`metrics.all` 保留所有有 evidence 的题（不含 C5 的 Overall）；`metrics.reachable`
只统计库中至少存在 1 条 evidence `dia_id` 的题，`InBlock-Full` 以该题实际存在的
evidence 集合为分母，用于剥离官方 `observation` 漏录的影响。

漏召回 `results/misses.json` 对 `hybrid_default` 和 `full_default` 的未命中题目记录
原始 `_fuse()` 视图，并把每条漏召回归因为：

1. `no_obs_for_evidence`：官方 `observation` 中没有该 `dia_id`；
2. `below_min_score`：余弦 < 0.35 且 FTS 未命中；
3. `outside_top_k`：存在但未进 `top_k`；
4. `budget_trimmed`：进了前 `top_k`，但被 token / `max_items` 裁掉。

## 只读阈值扫描

`--plan-sweep` 复用 `nightly._Nightly.plan()`，对
`heads_cos_min ∈ [0.35, 0.50, 0.55, 0.60, 0.65, 0.70, 0.75]` 统计每个阈值下预计要问的
pair 数，按 1.6 秒/对估算耗时；同时输出一次每个 event 的 top-`heads_vec_top_k`
候选 heads 余弦 P25 / P50 / P75 / P90。该模式不调用 4B、不写 `.db`，要求对应
样本已有缓存。

注意两个容易误读的点：

- Fuse 层按 RRF 原始顺序；In-Block 层按**渲染块展示顺序**。`R._render` 在项目内按
  `ts` 倒序排版，所以同一组在 Fuse@10 和 InBlock-Hit 上可能不同；`hybrid_wide`
  选得更多时 InBlock 命中通常上升，但块内最相关条目可能仍偏后。这是当前渲染
  行为的真实结果，不应把两层混成一个 `Hit@10`。
- `no_obs_for_evidence` 占比高是 LoCoMo 官方 observation 只覆盖部分对话轮次所致，
  不是 ingest 漏写；报告里把它单独列出，避免把数据集覆盖问题算到检索头上。
