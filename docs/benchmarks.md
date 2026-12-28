# Benchmarks & Empirical Findings (v0.7.2)

> **Status & honest note:** Personal API budget for further benchmarking is exhausted, so these experiments stop here for v0.7.2. Earlier runs also evolved iteratively as bugs and defaults were fixed (`before_dreamfix` → `before_deep3` → `full20` → `v0.7.2`), so treat these numbers as **directional engineering evidence** rather than a sterile leaderboard submission.

We ran **BEAM-128K (100K tier)**, a **2×2 `Dreaming × Edges` factorial ablation** on `chat_1`, and a single-chat **BEAM-1M/1** ablation (`944` events / `1,073` edges) to test two practical questions:
1. How much does **recall budget** matter under pure local vector retrieval + Dreaming?
2. Does **automatic edge building (decision model)** deliver measurable end-to-end QA gains?

**Short answer:** Dreaming delivers huge gains at low recall budgets (`+0.22` to `+0.27` in `eco`) in ~1 minute, while automatic edge building costs hours of compute on large libraries and stays within **`±0.01` noise** on single-shot QA. That is why **v0.7.2 disables the edge decision model by default (`edges.schedule: off`)** and falls back to local vector RAG + Dreaming.

---

## 1. Setup

- **Dataset:** BEAM-128K (100K tier: 20 chats, 400 questions, 10 categories × 40) and BEAM-1M/1 (1 chat, 625 turns, 944 events, 1,073 edges, 20 questions).
- **Models:** Writer & Dreaming = `qwen4-35b-a3b` (`EVENTMEM_LANG=en`); QA & Judge = `deepseek-v4.1-flash-1214` (unlimited `max_tokens`, 2 concurrency, `parse_err=0`).
- **Retriever:** Pure local vector `Qwen3-Embedding-0.6B` int8 ONNX (`rrf_fts_weight: 0.0`, no reranker, single-shot recall without multi-turn tool calls).
- **Edge judge:** Local 4B decision model (`llama-logprobs`, active heads top-10 + superseded supplement `cap=3`).
- **Recall presets:**
  - `eco`: `budget=700, min_score=0.60, top1_margin=0.05, top_k=20, max_items=12`
  - `normal`: `budget=1200, min_score=0.45, top1_margin=0.08, top_k=40, max_items=24`
  - `effort`: `budget=2000, min_score=0.00, top1_margin=0.00, top_k=200, max_items=200`
  - `max_4000`: `budget=4000, min_score=0.00, top1_margin=0.00, top_k=200, max_items=200` (experiment only, not a default preset)

---

## 2. BEAM-100K (20 chats, 3,198 events, 2,610 edges, 400 Qs)

### 2.1 Version evolution (`effort`, 2,000 tok)

| Stage | Score | Key change |
| --- | ---: | --- |
| `before_dreamfix` | 0.5682 | Initial 20-chat run (Dreaming bugs present) |
| `before_deep3` | 0.5747 | Fixed incremental/basic Dreaming (`+0.0065`) |
| `full20` | 0.5842 | Fixed 3 Deep Dreaming bugs (`+0.0095`) |
| `v0.7.2 effort` | **0.6003** | Chronological rendering + recall tweaks (`+0.0161`) |

### 2.2 Main comparison (400 Qs, pre-`58cb97b` confidence gating)

| Config | Edges | Score | Avg Recall Tok | Avg Events | Zero Recalls | QA Latency |
| --- | :---: | ---: | ---: | ---: | ---: | ---: |
| `vec_700` | No | 0.5204 | 543.6 | 7.42 | 70 (17.5%) | 4.99s |
| `eco` | Yes | 0.5289 | 552.7 | 7.44 | 70 (17.5%) | 5.19s |
| `normal` | Yes | 0.5782 | 1247.9 | 17.16 | 0 (0.0%) | 5.51s |
| `effort` | Yes | 0.6003 | 2281.5 | 32.18 | 0 (0.0%) | 5.56s |
| `max_4000` | Yes | 0.6216 | 4565.5 | 63.83 | 0 (0.0%) | 7.07s |
| `vec_4000` | No | **0.6334** | 4560.9 | 64.36 | 0 (0.0%) | 6.74s |

Paired win/loss analysis (400 Qs):
- `eco - vec_700 = +0.0085` (**65W / 60L / 275T**, `78/125` differing questions had identical recalled IDs).
- `max_4000 - vec_4000 = -0.0118` (**65W / 60L / 275T**; `74%` of the negative sum came from 4 `abstention` questions, and excluding `abstention` it was still `64W / 56L`, `-1.21` sum).
- Real edge wins did appear in `temporal_reasoning` (`+0.0750`, 6W/0L) and `contradiction_resolution` (`+0.0532`, 16W/9L) at 4K budget.
- Root-cause audit of `改变`/`否定` edges across all 20 chats (`n=367`): **48.0% had `conf < 0.60` and 71.7% had `conf < 0.70`**. This led directly to commit `58cb97b` (confidence gating `<0.70` blocked, `0.70–0.85` linear soft penalty, `>=0.85` full penalty, plus `因为`/`细化` Tier-1 expansion and in-block anchors).

---

## 3. BEAM-100K `chat_1` 2×2 Factorial: `Dreaming × Edges` (20 Qs)

| Preset | `D0_E0` (no D, no E) | `D0_E1` (no D, E) | `D1_E0` (D, no E) | `D1_E1` (D, E) | Dreaming gain (`D1-D0`) |
| --- | ---: | ---: | ---: | ---: | ---: |
| `eco` (700) | 0.3000 | 0.2867 | **0.5658** | 0.5083 | **+0.22 to +0.27** |
| `effort` (2000) | 0.5254 | 0.5150 | 0.5579 | **0.6700** | +0.03 to +0.16 |
| `max_4000` (4000) | 0.5508 | 0.4921 | 0.5363 | **0.5862** | -0.01 to +0.09 |

*Caveat:* Only 20 questions, and LLM Dreaming output length varied between runs (`D1_E0` `context.md`: 2,412 chars vs `D1_E1`: 1,490 chars). Directionally: **Dreaming dominates at small budgets**, and without Dreaming, edges hurt across all 3 tiers (`-0.01` to `-0.06`).

---

## 4. BEAM-1M/1 Single Chat (944 events, 1,073 edges, 20 Qs, with `58cb97b`)

- **Build time:** Ingest `2,433.6s` | Edge judging **`7,208.0s` (~2 hours, `13,922` pairs)** | Dreaming **`73.9s` (~1.2 min)**.
- **`58cb97b` gating on 1M/1:** `127/189` `改变`/`否定` edges `<0.70` blocked, `18` soft (`0.70–0.85`), `44` full (`>=0.85`); `291/310` `因为`/`细化` edges `>=0.75`.

| Config | Edges | Score | Avg Tok | Avg Events | Zero Recalls |
| --- | :---: | ---: | ---: | ---: | ---: |
| `vec_700` | No | 0.6213 | 556.0 | 6.70 | 5/20 |
| **`eco` (700)** | **Yes** | **0.6319** | 568.9 | 6.55 | 5/20 |
| `normal` (1200) | Yes | 0.5860 | 1244.8 | 15.00 | 0/20 |
| `effort` (2000) | Yes | 0.5673 | 2292.9 | 27.80 | 0/20 |
| `vec_2000` | No | 0.5803 | 2277.4 | 28.00 | 0/20 |
| `max_4000` (4000) | Yes | 0.6010 | 4565.4 | 56.90 | 0/20 |
| `vec_4000` | No | 0.6091 | 4542.1 | 56.80 | 0/20 |

**Why did `eco` (0.6319) beat `max_4000` (0.6010) and `vec_4000` (0.6091) on 1M/1?**
1. **Unbounded 4000-tok fills with noise at scale:** In 100K (160 events), 4K covered 40% of the DB. In 1M/1 (944 events), 4K covers only 6%, and with `min_score=0` the extra 45–50 events diluted attention on `contradiction_resolution` and `multi_session_reasoning` while still missing the same unretrieved needles.
2. **Strong Dreaming fallback:** `eco` got 5 zero-recalls (full reliance on `user-preferences.md` + `context.md`) and still scored `3.5/5` on them—including `0.500` on `event_ordering Q4` vs `0.300` for 4K.
3. **Small-sample variance:** `eco` vs `vec_4000` (`+0.0228`) is only **`+0.46` total points** across 20 questions.

---

## 5. Offline LoCoMo Reference

See [`benchmarks/locomo/README.md`](../benchmarks/locomo/README.md) for the earlier offline retrieval-only LoCoMo tables (`vec_only` `86.5%` Fuse@10 vs `fts_only` `71.0%`), which motivated switching the default recall ranking to pure vector (`rrf_fts_weight: 0.0`) in v0.7.0.

---

## 6. Open Questions — Community Help Needed

We genuinely need your help! Personal API budget for testing is gone, and many questions remain unresolved:

- **More benchmarks:** Multi-chat BEAM-1M runs, other embedding models, stronger/different judge models, and post-`58cb97b` 400-question re-evaluations.
- **How to make edges actually pay off:** Should edges only feed **Dreaming** as conflict hints instead of altering recall ranking? Or should they be reserved for multi-turn graph traversal (`mem_neighbors`)?
- **Scaling recall budgets:** How should `min_score` and `budget_tokens` adapt as library size grows from 100 events to 10,000+ events?

If you can run experiments, share observations from real daily use, or open an Issue/PR with ideas, it would help tremendously.
