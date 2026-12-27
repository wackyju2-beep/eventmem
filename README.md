# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

*Memory that remembers what changed.*

A local, persistent memory layer for AI agents. It records decisions, attempts, results, changes, and lessons as structured events, links later events to the ones they revise, and optionally distills them into versioned, evidence-backed Markdown notes.

![The Star chart: a focused spiral galaxy of events, directed relations, and kind and relation filters](docs/img/graph-view.png)

*Screenshots show the DSH console (v0.7.0) in Simplified Chinese against an isolated temporary SQLite database of synthetic events. They contain neither personal data nor benchmark results.*

## Why eventmem?

**Facts change.** Instead of returning two conflicting chunks and asking the agent to guess which one is current, store the old event, the new event, and the directed relation between them:

```text
[11-05] decision  Use a 256 GB SSD as the mini PC's system disk.
[11-06] change    Switch the system disk to a 2 TB NVMe drive. → changes the decision above
```

When recall finds the older decision and that link exists, it resolves the `[current]` head to the hit's original position and applies a soft penalty to the stale event itself so evolution history remains legible without crowding the context budget. Missing or incorrect links still affect what the agent sees; see [Limitations](#limitations).

**Events distill into living notes.** Optional **Dreaming** reads incremental change cursors (or runs windowed **Deep Dreaming**) with an independent LLM, producing versioned claims tied to source event IDs and syncing them into managed Markdown (`user-preferences.md` and per-project `summary.md` / `context.md`) without overwriting manual edits.

**One memory across hosts.** Hermes, DSH, Antigravity, Codex, and generic MCP clients can share the same local SQLite database over loopback HTTP or an SSH tunnel. They share recorded events and relations, not raw conversation transcripts.

## Console: four workspaces

Open **Memory console** (`记忆后台`) from the DSH sidebar or the Hermes desktop status bar; Antigravity ships an embedded MCP App console with the same workspace model. The console includes an **8-step illustrated onboarding guide modal** (`Memory Console Guide`, reopenable anytime from **Settings → Guide**) and a clickable top-bar run readout. The host console supports English and Simplified Chinese. Appearance can follow the host theme or lock to **Light** (Paper) or **Dark** (Obsidian), without inheriting host accent colors.

### Archive

Browse and edit standing preferences in place (grouped by Markdown heading), open any project to edit its one-line summary and longer context, or jump from project/kind cards straight into the Star chart. The **Session activity** view shows event counts and activity timestamps—not transcripts or generated summaries. **Memory pulse** summarizes total atoms, active edges, judged pairs, and kind distribution. Preference saves check the raw Markdown before writing so concurrent edits are not silently overwritten.

![Archive with standing preferences, project archive and memory pulse](docs/img/archive.png)

### Star chart

Enter through the **Calendar** and **Projects** card stack (see the hero screenshot above). Pick a day on the activity heatmap or a project to fly into its radial/spiral galaxy. Interactions include smooth FLIP preview morph/swap transitions, a hover crosshair reticle, and a **right-docked side-by-side compare panel** when hovering or pinning a second atom while inspecting an atom. Pan and zoom, filter by kind or relation in the bottom dock, or narrow by date, project, and session. Pin a second atom to shift the chart into the space beside both cards. A hover alone keeps the star under the pointer.

Search opens a ranked **List**. Choose **Star chart** to explore the same matches and switch back without losing your place. An optional user request summary (`user_cue`) appears above the memory and can be edited separately. Text queries use chat recall priorities, including related events and supersession, with a result count instead of a token budget and no conversation history. Scores show cosine similarity for direct vector matches. Without an encoder, search uses full text. Exact IDs and ranges (`#56`, `30-42`) work offline.

Select an atom (event) or edge to inspect and edit it; **New** pre-fills the focused date and project. Multi-select atoms to update kind or project in bulk. Forgetting/deleting an atom requires inline confirmation and runs in a transaction—removing connected edges and cascading into Dreaming's derived Markdown, evidence, versions, and proposals.

### Dreaming

Dreaming is a top-level workspace for reviewing and maintaining distilled knowledge:

- **Incremental Dreaming** triggers on change thresholds (defaults: 30 changes, 60 minutes idle, or 24 hours max wait) using a monotonic change cursor. Read-only tools allow cross-scope reference (explicitly tagged `outside_scope` / `reference_only`) while all writes and `evidence` remain strictly confined to the current scope; recoverable tool-input errors are returned to the model instead of aborting the run.
- **Deep Dreaming** performs windowed discovery, cross-verification, proposal review, comment-based revision, bulk confirm/reject/apply/rollback, token/call budgets, and Cancel/Resume.
- **Multi-protocol LLM setup** supports OpenAI Chat Completions, OpenAI Responses, and Anthropic Messages, with multiple reusable providers/models, per-run `reasoning_effort`, optional `extra_body`, and default 256K context / 32K output budgets. Regular and deep runs share a unified model picker (an optional dedicated deep model can be cleared to follow the regular model). Legacy single-endpoint `dreaming.llm` configs remain compatible.
- **Safety invariants**: managed Markdown writes go through a crash-recoverable write-intent journal with optimistic locking; external manual edits are preserved on conflict. Turning Dreaming off or leaving the model unconfigured leaves ordinary reads, writes, and recall unchanged.

![Dreaming workspace with pending review queue, bulk actions and run history](docs/img/dreaming.png)

### Settings

**Settings** is reorganized into five subtabs consolidating configuration, maintenance, and live logs:

- **Models & backends**: unified **Embedding / Decision / Dreaming** tabs. Install local Embedding and local GGUF judge models independently, reorder the vertical draggable decision-chain node list (top runs first), and manage multi-provider Dreaming endpoints inline.
- **Schedule & policy**: queue and run controls, service connection, schedule modes (`immediate`, `interval`, `daily`, `weekly`, or `off`), recent passes, and memory budgets—character caps for standing preferences (`3,000`) and injected project context (`4,000`), plus the estimated token cap for event recall (`600`). (`skeleton_budget` remains in older configs and the UI as a compatibility no-op after the legacy project skeleton was removed.) Lowering a limit never truncates stored Markdown; over-budget preference writes are rejected.
- **Maintenance & rebuild**: historical **recalibration** (previews impact against saved probabilities, requires a matching preview token to apply, and respects recorded manual edge deletions), historical **backfill** (asks a backend to judge previously unjudged pairs), vector re-embedding, and clear-edges-and-rerun.
- **Appearance**: choose Follow host, Light (Paper), or Dark (Obsidian).
- **Live logs**: streaming daemon logs with search, level filter, and tail follow.

![Settings with service schedule, backend chain, Dreaming models and memory budgets](docs/img/settings.png)

## Quick start

| Capability | Requirements |
| --- | --- |
| Store events & literal FTS5 search | Python 3.11+, SQLite with FTS5 and the `trigram` tokenizer, plus a host adapter. No GPU or judge model needed. |
| Semantic recall & Star chart text search | Optional vector runtime and a local ONNX embedding model (e.g., Qwen3-Embedding-0.6B `tokenizer.json` + `model_int8.onnx`) in the [model directory](docs/settings.md), or an OpenAI-compatible HTTP `/v1/embeddings` endpoint. Without an encoder, recall falls back to FTS5 and Star chart ID search still works. |
| Turn-end event extraction | A working auxiliary model in the host (local or remote). |
| Automatic relation building | One running daemon and a configured decision backend (CPU backends supported). |
| Dreaming (incremental & deep) | Optional independent LLM endpoint (`openai-chat`, `openai-responses`, or `anthropic`). See [`examples/dreaming.yaml`](examples/dreaming.yaml). |
| Cross-machine sharing | One daemon per database, accessed over SSH tunneling. |

### Linux + Hermes

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

Merge into `${HERMES_HOME:-$HOME/.hermes}/config.yaml` (keeping any other enabled plugins):

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

Restart Hermes processes, start a new session, and run **Cmd/Ctrl+K → Reload desktop plugins** in the desktop app. New installs launch the daemon on demand and exit after 10 idle minutes; pass `--autostart` for always-on login startup, or `--links-only` to link plugins without touching the daemon. Only `--no-autostart` or `--uninstall` removes existing autostart.

Manual launch example from the clone:

```bash
em_home="${HERMES_HOME:-$HOME/.hermes}"
"$HOME/.hermes/hermes-agent/.venv/bin/python" adapters/hermes/run.py daemon \
  --hermes-home "$em_home" --db "$em_home/eventmem/events.db" --host 127.0.0.1 --port 9123
```

Health check: `curl -fsS http://127.0.0.1:9123/api/health`. The daemon's `/` serves a lightweight operations page; use **Memory console** in the desktop app for the four full workspaces.

> **Hermes Catalog Edition:** [`adapters/hermes-catalog/eventmem/`](adapters/hermes-catalog/eventmem/README.md) is an alternative **provider-only** build for the official Hermes plugin catalog. It excludes the daemon, worker, graph, console, and local Dreaming credential handling (secrets come only through Hermes' profile secret scope).

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

The installer sets up a venv, installs core, PyYAML, and the optional vector runtime, starts the daemon on `127.0.0.1:9123`, and runs a self-check. New installs run on demand (10-minute idle timeout); pass `-Autostart` for always-on startup, `-NoPythonInstall` or `-NoVector` to skip optional steps, and `-RequireToken` to require Bearer auth. Data lives in `%HERMES_HOME%\eventmem` (or `%USERPROFILE%\.hermes\eventmem`).

In DSH, go to **Plugins → Add plugin** and select `D:\eventmem\adapters\dsh`. If you used `-RequireToken`, point `tokenFile` under **Settings → Schedule & policy → Service connection** to the printed `daemon.token` path. Details: [DSH adapter guide](adapters/dsh/README.md).

### Antigravity

Requires Node.js ≥ 20 with **zero npm dependencies**. Provides 8 MCP tools, lifecycle hooks (prefetch, post-tool reminder, detached turn-end extraction), and an embedded MCP App console:

```bash
agy plugin validate --strict ./adapters/antigravity
agy plugin install ./adapters/antigravity
```

Details: [Antigravity adapter guide](adapters/antigravity/README.md).

### Codex

Run `node adapters/codex/install.mjs` with the daemon available. Review and trust the six hooks in `/hooks`. On the desktop host, run `node adapters/codex/desktop.mjs` (add `--ssh mint` for a remote Mint runtime). Pin **记忆后台** under **More → Customize sidebar** to open the shared React console inside the app. Automatic turn extraction uses an additional Codex model call by default. See the [Codex adapter guide](adapters/codex/README.md) for settings, opt-out and service controls.

### Generic MCP clients

[`adapters/mcp/`](adapters/mcp/README.md) is a thin stdio or Streamable HTTP proxy for Cursor, Claude Desktop, Gemini web, and other MCP clients. It never opens SQLite, supports a physical `--read-only` mode, and includes Bearer auth plus single-user OAuth 2.0 (PKCE, refresh rotation, scrypt password hash) for remote HTTP clients.

### Share over SSH

Run one daemon on the machine owning the database. In DSH, select **Memory console → Settings → Schedule & policy → Service connection → Remote memory**, enter a non-interactive SSH alias, test, and save. If local port `9123` is busy, use `http://127.0.0.1:9124` (updating both `baseUrl` and `tunnelLocalPort` when editing config manually). Pin `expectDbId` from `/api/health` to avoid silently connecting to another database.

Or maintain the tunnel yourself:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

When managing your own forward, set `EVENTMEM_NO_LOCAL_LAUNCH=1` in the client host environment so it does not spawn a competing local daemon while the tunnel is down.

**Handoff check:** record a distinctive result in one host (e.g., DSH), start a new session in another (e.g., Hermes or Antigravity), recall it, and run `expand` on the returned ID to inspect its project and source.

## How it works and architecture

1. **Record.** Agents write events explicitly via `evt_add` (with optional `user_cue`, `project`, `links`, and long `artifact` payloads), or adapters ask the host's auxiliary model to extract 0–3 events at turn end.
2. **Relate.** The worker selects candidate pairs and passes optional `user_cue` context alongside event text to the decision model. It probes the ordered decision chain once per pass and sticks to the first available backend for the whole pass; failures never advance the cursor or mix distributions mid-pass.
3. **Recall.** Starting in v0.7.0, recall defaults to **pure vector ranking** (`rrf_vec_weight: 1.0`, `rrf_fts_weight: 0.0`, `min_score: 0.62`, `top1_margin: 0.05`) with project-rank recency decay, automatically falling back to FTS5 when no encoder is available. Set `rrf_fts_weight > 0` to enable weighted hybrid RRF. Temporal queries support `after`, `before`, `around` (`window_days`), and `include_stale`. Stale hits resolve their `[current]` head to the hit's original rank and take a soft penalty (`STALE_RANK_PENALTY = 6`). The legacy project skeleton segment has been removed in favor of `summary.md` + `context.md`; `project_hint` and `project_context` are deduplicated per session.
4. **Dream.** Incremental and Deep Dreaming read the monotonic `dream_change_log` cursor, attach structured event evidence, maintain versioned claims, and apply crash-safe updates to managed Markdown files. Incremental Dreaming permits cross-scope read-only reference while keeping writes and `evidence` strictly scoped.

`eventmem_core` owns storage (**SQLite schema v17** + Markdown front memory), recall, relations, and Dreaming. Hermes accesses it in-process (except dashboard Archive/Dreaming/Settings routes, which proxy through the daemon); DSH, Antigravity, Codex, and MCP talk solely to the daemon's HTTP data plane (`/api/mem/*`) without opening SQLite. Shared UI assets live in `shared/graph` and `shared/theme`.

Canonical stored/API labels remain Chinese in both UI languages: kinds `决定 / 尝试 / 结果 / 变更 / 教训` (decision, attempt, result, change, lesson) and relations `改变 / 否定 / 重复 / 因为 / 细化` (change, negate, repeat, because, refine).

### Security boundary

- Keep SQLite and its WAL on local disk (never a network share) and run **one daemon per database**.
- The daemon binds loopback by default and rejects non-loopback binds without `--token` or `--token-file`. Loopback requests validate both `Host` and `Origin` to block DNS rebinding and cross-origin POSTs; request/response sizes are bounded.
- Settings files are written with `0o600` permissions. Dreaming provider keys are origin-pinned (cleared if `base_url` origin changes), block `EVENTMEM_*` env references, and strip auth headers on cross-origin HTTP redirects.
- The Hermes catalog edition strips local Dreaming credential paths completely and reads optional secrets only through Hermes' profile secret scope.
- Local storage does not imply local inference: configured remote extraction, embedding, decision, or Dreaming endpoints receive the text they process.

## Offline evaluation (LoCoMo)

These numbers cover offline retrieval and edge-aware evolution only—not end-to-end LLM answer accuracy or automatic extraction quality. Datasets and model weights are not bundled.

On LoCoMo's official `observation` atomic facts (10 conversations, 1,982 scored questions; Reachable subset `N=1,296` excluding C5 adversarial questions) using local `Qwen3-Embedding-0.6B` ONNX and FTS5:

| Setting | Fuse@10 | InBlock-Hit / Full | AvgTok |
| --- | ---: | ---: | ---: |
| `fts_only` | 71.0% | 72.8% / 62.2% | 389 |
| `vec_only` | 86.5% | 88.1% / 76.5% | 394 |
| `hybrid_default` (`1.0 : 0.30`, 600 tok / 12 items) | 85.8% | 87.6% / 75.8% | 392 |
| `hybrid_wide` (2,000 tok / 24 items) | 85.8% | 92.4% / 82.2% | 734 |

Because `vec_only` outperformed both `1.0 : 1.0` and `1.0 : 0.30` hybrid fusion at the default budget (`86.5%` Fuse@10, `88.1% / 76.5%` InBlock), v0.7.0 switches the default to pure vector ranking (`rrf_fts_weight: 0.0`) with automatic FTS5 fallback when no encoder is available.

On `conv-26` (1,550 pairs judged by the local 4B model), `margin` stays `0.15`. With `STALE_RANK_PENALTY = 6`, edge-aware recall stays at InBlock-Hit `86.78%` / InBlock-Full `76.03%`, while resolved `[current]` hits rose from 20 to 35 questions and redundant stale hits fell from 40 to 13. Reproduction and per-category tables: [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md).

## Documentation

| Topic | Guide |
| --- | --- |
| Core, hosts, and data flow | [Architecture](docs/architecture.md) |
| Star chart interaction and shared renderer | [Memory atlas](docs/graph-atlas.md) |
| Relations, evidence, and thresholds | [Relations](docs/relations.md) |
| Preview/apply and historical safety | [Recalibration safety](docs/recalibration-safety.md) |
| Decision protocols, packs, and models | [Backends](docs/backends.md) · [Example packs](examples/backends/) |
| Configuration layers, budgets, and Dreaming | [Settings](docs/settings.md) · [`examples/dreaming.yaml`](examples/dreaming.yaml) |
| HTTP data plane and authentication | [API](docs/api.md) |
| Host adapters | [DSH](adapters/dsh/README.md) · [Antigravity](adapters/antigravity/README.md) · [Codex](adapters/codex/README.md) · [MCP](adapters/mcp/README.md) · [Hermes catalog](adapters/hermes-catalog/eventmem/README.md) · [Historical brief](docs/ADAPTER-BRIEF.md) |
| Benchmarks | [Smoke suite](benchmarks/README.md) · [LoCoMo](benchmarks/locomo/README.md) |
| Release history | [CHANGELOG](CHANGELOG.md) |

<a id="limitations"></a>

## Limitations and design choices

- Designed for evolving facts and project history; for static document corpora, ordinary RAG is simpler. Data from other memory tools is not imported automatically, and agents can still pick the wrong project.
- Automatic relation judgment and Dreaming are fallible. Policies favor omitting uncertain edges; measuring precision/recall requires human-labeled data.
- `evt_add` validates supplied `links` after committing events; edge failures are returned in `edge_errors` without rolling back events.
- This is a personal project, not a hosted service or immutable audit log. Events, edges, and managed notes can be edited or permanently deleted. Back up `events.db` and `front/` before upgrades.

## Motivation

I built eventmem for my own agent running on a GPU-less mini PC. Chunked recall kept returning paragraphs containing outdated facts with no clue about what had changed, leaving the agent to guess and occasionally repeat stale numbers as current. I wanted the change itself—and the distilled understanding backed by it—to be inspectable, editable data.

## Development and license

The [CI workflow](.github/workflows/tests.yml) runs all `tests/test_*.py` scripts on Ubuntu (Python 3.11 and 3.12), validates the Hermes catalog copy, runs `benchmarks/run.py` (model-free, network-free smoke), tests `adapters/mcp` in an isolated job, runs Node 22 adapter/UI/host/Antigravity syntax & regression suites on Ubuntu and Windows, verifies generated graph artifacts, and checks Windows installer contracts.

Licensed under the [MIT License](LICENSE). Third-party model weights are not bundled and remain under their own licenses.
