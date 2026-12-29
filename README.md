# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

*Local-first, zero-monthly-fee memory for AI agents: vector RAG + layered Dreaming.*

A local, persistent memory layer for AI agents. It records decisions, attempts, results, changes, and lessons as structured events, distills them into versioned, evidence-backed Markdown notes (**Dreaming**), and optionally tracks directed change relations between events.

> **v0.7.2 default change — edge decision model is now OFF by default (`edges.schedule: off`).**
> We ran BEAM-100K (400 Qs) and BEAM-1M/1 benchmarks comparing vector+Dreaming with and without the edge decision model. The difference stayed within **`±0.01`** while edge judging took hours on larger libraries—and we haven't figured out how to make it consistently pay off yet. To keep eventmem simple and GPU-free out of the box, v0.7.2 defaults to **pure local vector RAG + Dreaming**.
> **Want the original temporal change / supersession tracking and star-chart edges?** You can turn the decision model back on anytime in **Settings → Models & backends / Schedule & policy** (existing configs that explicitly set `edges.schedule` are left untouched).

> **Help wanted:** I've run out of personal API budget for further benchmarking, and there are still many things I haven't figured out yet. A concise summary of our empirical results lives in [`docs/benchmarks.md`](docs/benchmarks.md). If you can run more benchmarks, share real-world feedback, or propose better designs for evolving memory, **I would genuinely appreciate your help via Issues or PRs.**

![The Star chart: a focused spiral galaxy of events, directed relations, and kind and relation filters](docs/img/graph-view.png)

*Screenshots show the DSH console in Simplified Chinese against an isolated temporary SQLite database of synthetic events. They contain neither personal data nor benchmark results.*

## Why eventmem?

- **Zero monthly fee, local-first RAG.** Store structured events (`decision`, `attempt`, `result`, `change`, `lesson`) in local SQLite (schema v17) with pure local vector ranking (`Qwen3-Embedding-0.6B` int8 ONNX by default, automatic FTS5 fallback when no encoder is configured). No cloud subscription, no heavy CPU reranker.
- **Layered Dreaming that actually moves the needle.** Optional **Dreaming** reads incremental change cursors (or runs windowed **Deep Dreaming**) with an independent LLM, producing versioned, evidence-backed Markdown notes (`user-preferences.md` and per-project `summary.md` / `context.md`). Full-document `EDIT_DOC` with strict character budgets, Diff review/rollback, and scheduled or instant range triggers keep notes clean without overwriting manual edits.
- **Recall presets tuned for daily use.** Switch cleanly between **`Eco`** (default: `700` tok / `min_score 0.60`), **`Normal`**, **`Effort`**, and **`Custom`**—no more hunting through nested settings.
- **Optional evolution & provenance layer.** When you enable the decision model, eventmem judges directed relations (`change`, `negate`, `repeat`, `because`, `refine`) and lets you inspect them in the Star chart. Since v0.7.2, stale penalties are gated by edge confidence (`<0.70` ignored, `0.70–0.85` linear soft penalty, `>=0.85` full penalty) and high-confidence `because`/`refine` links surface as Tier-1 context and compact in-block anchors.
- **One memory across hosts.** Hermes, DSH, Antigravity, Codex, and generic MCP clients share the same local SQLite database over loopback HTTP or an SSH tunnel.

## Console: four workspaces

Open **Memory console** (`记忆后台`) from the DSH sidebar, Hermes desktop status bar, or Codex desktop sidebar; Antigravity ships an embedded MCP App console with the same workspace model. The console includes an **8-step illustrated onboarding guide** (reopenable anytime from **Settings → Guide**) and **independent UI / prompt language switching** (English & Simplified Chinese). Appearance follows the host theme or locks to **Light** (Paper) or **Dark** (Obsidian).

### Archive
Browse and edit standing preferences in place, open any project to edit its summary and context, or jump straight into the Star chart. **Session activity** shows counts and timestamps (not raw transcripts); **Memory pulse** summarizes atoms, edges, judged pairs, and kind distribution. Saves check raw Markdown before writing to avoid silent overwrites.

![Archive with standing preferences, project archive and memory pulse](docs/img/archive.png)

### Star chart
Enter via the **Calendar** and **Projects** card stack. Pick a day or project to fly into its radial/spiral galaxy. Includes smooth FLIP transitions, a hover crosshair reticle, and a **right-docked side-by-side compare panel**. Search opens a ranked **List** with optional `user_cue` summaries above each memory, matching chat recall priorities; exact IDs/ranges (`#56`, `30-42`) work offline. Select atoms or edges to edit, batch-update kind/project, or forget/delete transactionally (cascading into Dreaming notes and evidence).

### Dreaming
- **Incremental & scheduled Dreaming** trigger on change thresholds, idle windows, or calendar schedules using a monotonic change cursor. Read-only tools allow cross-scope reference (`outside_scope` / `reference_only`) while writes and `evidence` stay strictly scoped.
- **Deep Dreaming** runs windowed discovery, cross-verification, proposal review, comment-based revision, bulk confirm/reject/apply/rollback, and Cancel/Resume.
- **Full-doc `EDIT_DOC` + Diff review + error recovery:** strict budget framing, visual diff review before/after edits, recoverable tool-input errors, and automatic JSON/summary retries.
- **Multi-protocol LLM setup:** OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages with multiple reusable providers/models and per-run `reasoning_effort`.

![Dreaming workspace with pending review queue, bulk actions and run history](docs/img/dreaming.png)

### Settings
Five subtabs keep everything clear:
- **Models & backends:** unified **Embedding / Decision / Dreaming** tabs. Manage local Embedding models, multi-provider Dreaming endpoints, and (optionally) local GGUF judge models with a draggable fallback chain.
- **Schedule & policy:** `Eco / Normal / Effort / Custom` **recall presets** and matching **edge candidate presets**, schedule mode (`off` by default in v0.7.2, or `immediate` / `interval` / `daily` / `weekly`), service connection, and memory budgets.
- **Maintenance & rebuild:** historical **recalibration** (preview token required), **backfill**, vector re-embedding, and clear-edges-and-rerun.
- **General & Appearance:** independent **UI language** and **prompt language** toggles, plus Follow host / Light (Paper) / Dark (Obsidian).
- **Live logs:** streaming daemon logs with search, level filter, and tail follow.

![Settings with service schedule, backend chain, Dreaming models and memory budgets](docs/img/settings.png)

## Quick start

| Capability | Requirements |
| --- | --- |
| Store events & literal FTS5 search | Python 3.11+, SQLite with FTS5 (`trigram`), plus a host adapter. No GPU or judge model needed. |
| Semantic recall & Star chart search | Optional local ONNX embedding model (e.g., Qwen3-Embedding-0.6B `model_int8.onnx`) or OpenAI-compatible `/v1/embeddings`. Falls back to FTS5 automatically. |
| Turn-end event extraction | A working auxiliary model in the host (local or remote). |
| Dreaming (incremental & deep) | Optional independent LLM endpoint (`openai-chat`, `openai-responses`, or `anthropic`). See [`examples/dreaming.yaml`](examples/dreaming.yaml). |
| Automatic edge building *(optional, off by default)* | Running daemon + configured decision backend + `edges.schedule` enabled in Settings. |
| Cross-machine sharing | One daemon per database, accessed over SSH tunneling. |

### Linux + Hermes

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

Merge into `${HERMES_HOME:-$HOME/.hermes}/config.yaml`:

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

Restart Hermes processes, start a new session, and run **Cmd/Ctrl+K → Reload desktop plugins**. Health check: `curl -fsS http://127.0.0.1:9123/api/health`.

> **Hermes Catalog Edition:** [`adapters/hermes-catalog/eventmem/`](adapters/hermes-catalog/eventmem/README.md) is a **provider-only** build without the daemon, worker, graph, or console.

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

In DSH, go to **Plugins → Add plugin** and select `D:\eventmemdapters\dsh`. Supports DSH 0.4+ with cold-daemon recall tolerance. Details: [DSH adapter guide](adapters/dsh/README.md).

### Antigravity

Node.js ≥ 20, **zero npm dependencies**, 8 MCP tools, lifecycle hooks, and an embedded MCP App console:

```bash
agy plugin validate --strict ./adapters/antigravity
agy plugin install ./adapters/antigravity
```

Details: [Antigravity adapter guide](adapters/antigravity/README.md).

### Codex

Run `node adapters/codex/install.mjs` with the daemon running, then review and trust the hooks in `/hooks`. On desktop, run `node adapters/codex/desktop.mjs` (`--ssh mint` for remote runtime) and pin **记忆后台** under **More → Customize sidebar**. Details: [Codex adapter guide](adapters/codex/README.md).

### Generic MCP clients

[`adapters/mcp/`](adapters/mcp/README.md) is a thin stdio or Streamable HTTP proxy with physical `--read-only` mode, Bearer auth, and single-user OAuth 2.0 (PKCE, refresh rotation, scrypt password hash).

### Share over SSH

Run one daemon on the machine owning the database. In DSH, use **Settings → Schedule & policy → Service connection → Remote memory**, or forward manually:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

Set `EVENTMEM_NO_LOCAL_LAUNCH=1` when managing your own forward so the client doesn't launch a competing local daemon.

## Architecture & recall flow

1. **Record:** Agents call `evt_add` (with optional `user_cue`, `project`, `links`, `artifact`), or turn-end extraction writes 0–3 events. Embedding text now respects the configured prompt language (`Q: ... | ...` for English, `问：…｜…` for Chinese).
2. **Recall (default path):** Pure vector ranking (`rrf_vec_weight: 1.0`, `rrf_fts_weight: 0.0`) with **Eco (`700` tok / `min_score 0.60`)**, **Normal**, **Effort**, or **Custom** presets, chronological rendering, and FTS5 fallback when no encoder is available.
3. **Dream:** Incremental and Deep Dreaming read `dream_change_log` and apply crash-safe updates to managed Markdown (`user-preferences.md`, `summary.md`, `context.md`).
4. **Relate *(optional, off by default)*:** When enabled (`edges.schedule` ≠ `off`), the worker probes the decision chain and judges directed relations (`改变 / 否定 / 重复 / 因为 / 细化`). Confidence gating ignores weak `改变`/`否定` edges (`<0.70`), applies linear soft penalty for `0.70–0.85`, and full penalty for `>=0.85`; high-confidence `因为`/`细化` edges expand Tier-1 context and render compact in-block anchors.

### Security boundary

- Keep SQLite and its WAL on local disk; run **one daemon per database**.
- Loopback bind by default; non-loopback binds require `--token` or `--token-file`. Validates `Host` and `Origin` against DNS rebinding and cross-origin POSTs.
- Settings files use `0o600`. Dreaming keys are origin-pinned, block `EVENTMEM_*` env references, and strip auth headers on cross-origin redirects.
- Local ONNX embeddings stay entirely offline. If you configure an HTTP embedding endpoint (`embedding.backend: openai`), it receives event text (kind, project name, optional user cue), query text, and active project names and `summary.md`. Active projects' `context.md` stays local by default for HTTP encoders and is only sent when `embedding.send_project_context: true` is explicitly enabled.

## Benchmarks (appendix)

Our BEAM-100K (400 Qs), 2×2 `Dreaming × Edges` factorial, and BEAM-1M/1 (944 events) findings—along with open questions and why `edges.schedule` now defaults to `off`—are documented in **[`docs/benchmarks.md`](docs/benchmarks.md)** (and earlier offline LoCoMo retrieval tables in [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md)).

## Documentation

| Topic | Guide |
| --- | --- |
| Benchmarks & open questions | [Benchmarks](docs/benchmarks.md) · [LoCoMo](benchmarks/locomo/README.md) · [Smoke suite](benchmarks/README.md) |
| Core, hosts, and data flow | [Architecture](docs/architecture.md) |
| Star chart interaction | [Memory atlas](docs/graph-atlas.md) |
| Relations, evidence, and thresholds | [Relations](docs/relations.md) · [Recalibration safety](docs/recalibration-safety.md) |
| Decision protocols & packs | [Backends](docs/backends.md) · [Example packs](examples/backends/) |
| Configuration layers & Dreaming | [Settings](docs/settings.md) · [`examples/dreaming.yaml`](examples/dreaming.yaml) |
| HTTP data plane & auth | [API](docs/api.md) |
| Host adapters | [DSH](adapters/dsh/README.md) · [Antigravity](adapters/antigravity/README.md) · [Codex](adapters/codex/README.md) · [MCP](adapters/mcp/README.md) · [Hermes catalog](adapters/hermes-catalog/eventmem/README.md) |
| Release history | [CHANGELOG](CHANGELOG.md) |

## Limitations & license

- Designed for evolving facts and project history; for static documents, plain RAG is simpler.
- Automatic extraction, Dreaming, and optional relation judgment can make mistakes. Back up `events.db` and `front/` before upgrades.
- Licensed under the [MIT License](LICENSE). Third-party model weights are not bundled.
