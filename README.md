# eventmem

[![tests](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml/badge.svg)](https://github.com/wackyju2-beep/eventmem/actions/workflows/tests.yml) [![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**English** · [简体中文](README.zh-CN.md)

*Memory that remembers what changed.*

A local, persistent memory layer for AI agents. It records decisions, attempts, results, changes and lessons as events, and can link a later event to the one it changes.

![The Star chart: a focused spiral galaxy of events, directed relations, and kind and relation filters](docs/img/graph-view.png)

*The screenshots show the DSH console in Simplified Chinese, running in a test host against a temporary database of synthetic events. They show neither personal data nor benchmark results.*

## Why eventmem?

**Facts change.** Instead of leaving two conflicting chunks for an agent to reconcile, store the old event, the new event, and their relationship:

```text
[11-05] decision  Use a 256 GB SSD as the mini PC's system disk.
[11-06] change    Switch the system disk to a 2 TB NVMe drive. → changes the decision above
```

When recall finds the old decision and has that link, it can mark the decision as superseded and bring in the newer event. A missing or incorrect link can still change what the agent sees; see [Limitations](#limitations).

**Work moves between hosts.** DSH can record a deployment result under a project, and Hermes can recall it in a separate session, or vice versa. Both use the same eventmem database, not the same conversation history. Recall depends on what was recorded and on the query.

## Console: four workspaces

Open **Memory console** (记忆后台) from the DSH sidebar or the Hermes desktop status bar. The host console supports English and Simplified Chinese, though the Hermes Star chart still has Chinese controls. Appearance can follow the host's light/dark mode or use a fixed **Light** (paper) or **Dark** (obsidian) palette, without inheriting the host's accent colors.

### Archive

Edit standing preferences in place, or open a project to edit its one-line summary and longer context. Project and event-kind cards lead into the Star chart. The session view shows event counts and activity times, not transcripts or AI summaries. Preference edits check the original Markdown before saving, so a concurrent edit is not silently overwritten.

![Archive with standing preferences, project files and event counts](docs/img/archive.png)

### Star chart

Start with the **Calendar** and **Projects** card stack: pick a day on the heatmap or a project to open its spiral galaxy. Pan and zoom, filter by kind or relation in the dock, or narrow by date, project and session. The search bar accepts semantic text queries when the encoder is available, and exact IDs or ranges such as `#56` and `30-42` without it.

Select an atom (one event) or relation to inspect and correct it. **New** starts with the focused or filtered date and project. Deleting an atom requires a second click and permanently removes it and its connected relations in one transaction. You can also select multiple atoms to edit their kind or project together.

![Star chart entrance with stacked calendar and project cards and an activity heatmap](docs/img/console-overview.png)

### Settings

The console has four top-level spaces: **Archive**, **Star chart**, **Dreaming** and **Settings**. **Settings** keeps **Run & settings** and **Live logs** together. **01 Service & schedule** joins the queue and run controls, the service connection, auto-schedule switches and recent passes. Automatic runs can be triggered by new events, a polling interval, or a daily or weekly time on the daemon host; **Off** leaves manual runs available. **02 Models & backends** groups edge judgments (active chain and nodes), the local runtime and model management drawer, and the inline Dreaming model settings. **03 Memory budget** holds the four budget cards.

**Memory budget** separates the character limits for standing preferences and injected project context (3,000 and 4,000 by default) from the estimated token limits for event recall and the project skeleton (600 and 850 by default). Lowering a limit does not truncate stored text; over-budget preference writes are rejected. Saving future judgement settings does not rewrite history: historical recalibration previews the effect on saved judgements and requires a matching preview token to apply. Recorded manual edge deletions are respected; older deletions without a record cannot be inferred. Historical backfill is separate and asks a backend to judge previously unjudged pairs.

![Settings with the scheduler, backend chain, recent passes and memory budgets](docs/img/engine.png)

**Dreaming** is its own space with automatic-organize status, **Organize new** (incremental), **Start deep organizing**, the pending review queue and a unified run timeline. Pending items can be confirmed, rejected, or sent back to the model with comments; run and claim details show the redacted conversation that produced them. Configure its model inline under **Settings → Models & backends → Dreaming**, or open **Manage models & endpoints** to keep several API endpoints (with optional `extra_body` fields and explicit key clearing) and choose separate models and reasoning effort for incremental and deep organizing. Supported protocols are OpenAI Chat Completions, OpenAI Responses and Anthropic Messages; the legacy single-endpoint `dreaming.llm` config still works. Incremental passes trigger after 30 changes, 60 minutes idle, or 24 hours without processing. A claim takes effect in managed Markdown immediately, and its review status never leaks into normal recall or injection. Deep Dreaming starts from the **Dreaming** space with read-only exploration and proposal review. Star chart node details also let you forget a memory after an inline confirmation. Turning Dreaming off or leaving the model unconfigured leaves normal reads, writes, and recall unchanged. See [`examples/dreaming.yaml`](examples/dreaming.yaml), [settings](docs/settings.md), and the [data-plane API](docs/api.md).

## Quick start

| Capability | Requirements |
| --- | --- |
| Store events and search literal matches | Python 3.11+, SQLite with FTS5 and the trigram tokenizer, and a host adapter for agent integration. No GPU or relation judge required. |
| Add semantic recall and Star chart text search | Optional vector runtime and Qwen3-Embedding-0.6B ONNX files (`tokenizer.json` and `model_int8.onnx`) in the [model directory](docs/settings.md). Without the encoder, ordinary recall uses FTS5; Star chart ID search still works. |
| Extract events at turn end | A working auxiliary model in the host; it can be local or remote. |
| Build relations automatically | A daemon and a configured decision backend; a CPU backend is an option. |
| Use the full console or share across hosts | Full host integrations and one daemon per database. For cross-machine sharing, tunnel the HTTP API over SSH. |

### Windows + DSH

```powershell
git clone https://github.com/wackyju2-beep/eventmem.git D:\eventmem
Set-Location D:\eventmem
.\install.cmd
```

The installer creates a venv, installs core, PyYAML and the optional vector runtime, starts the daemon on `127.0.0.1:9123` and runs a self-check. A new install runs on demand and stops after 10 idle minutes. Use `-Autostart` for login startup and always-on operation. Reinstalling without a flag preserves existing startup; `-NoAutostart` explicitly removes it. The installer can install Python 3.12 with `winget`; use `-NoPythonInstall` or `-NoVector` to skip those optional steps. The data directory is `%HERMES_HOME%\eventmem` if set, otherwise `%USERPROFILE%\.hermes\eventmem`.

In DSH, choose **Plugins → Add plugin** and select `D:\eventmem\adapters\dsh`. The bundle is a separate install and uses local mode by default. Open **Memory console → Settings → Service connection**. If you installed with `-RequireToken`, point **token file (optional)** (`tokenFile`) at the `daemon.token` path printed by the installer. See the [DSH adapter guide](adapters/dsh/README.md) for version compatibility, options and manual self-check commands.

### Linux + Hermes

With Hermes installed, link the full integration:

```bash
git clone https://github.com/wackyju2-beep/eventmem.git ~/eventmem
cd ~/eventmem && bash ./install.sh
```

Merge this into `${HERMES_HOME:-$HOME/.hermes}/config.yaml`, keeping any existing enabled plugins. Both listed plugins are needed for the full console:

```yaml
memory:
  provider: eventmem
plugins:
  enabled: [eventmem-graph, eventmem-gui]
```

Restart the relevant Hermes host processes, start a new session, and use **Cmd/Ctrl+K → Reload desktop plugins** in the desktop app. `install.sh` links the Hermes plugins and starts the daemon. A new install runs on demand and stops after 10 idle minutes. Use `--autostart` for persistent startup; without either flag, reinstalling preserves already-enabled startup. Only `--no-autostart` or `--uninstall` removes it. To link plugins without installing or starting the daemon, use `--links-only`. For a manual launch from the clone, use the Python environment of your Hermes installation (adjust the interpreter path if needed):

```bash
em_home="${HERMES_HOME:-$HOME/.hermes}"
"$HOME/.hermes/hermes-agent/.venv/bin/python" adapters/hermes/run.py daemon \
  --hermes-home "$em_home" --db "$em_home/eventmem/events.db" --host 127.0.0.1 --port 9123
```

In another terminal, run `curl -fsS http://127.0.0.1:9123/api/health`. The daemon's own `/` serves a smaller operations UI; use the desktop status bar's **Memory console** for the four workspaces. The [Hermes catalog edition](adapters/hermes-catalog/eventmem/README.md) is an alternative **provider-only** install, not the full daemon or console. Antigravity users can install [`adapters/antigravity/`](adapters/antigravity/README.md).

The Hermes provider runs the standard launcher on demand: one health probe at session start, a detached standard launch (with `--idle-timeout 600`) only when that probe finds the configured loopback endpoint connection-unavailable, a health check every few minutes while connected, and no respawn after an explicit stop. In a tunneled setup where the daemon lives on another machine (see [Share over SSH](#share-over-ssh)), set `EVENTMEM_NO_LOCAL_LAUNCH=1` in the Hermes environment so the provider never spawns a competing local daemon against the forwarded port; a missing launcher otherwise fails silently.

### Share over SSH

Start the daemon on the machine that owns the database, using the same database as Hermes. In DSH, choose **Memory console → Settings → Service connection → Remote memory**, enter a working non-interactive SSH alias, then **Test connection** and **Save and reload**. If local port `9123` is already in use, set the daemon address to `http://127.0.0.1:9124` to use local port `9124`, leaving the remote port at `9123`. In manual adapter config, set both `baseUrl` and `tunnelLocalPort`, and set `tunnelRemotePort` to the actual remote port. Pin `expectDbId` from the intended daemon's health response so the client cannot silently adopt a different eventmem database on the local port.

Alternatively, keep DSH in local mode at `http://127.0.0.1:9124` and run the forward yourself, replacing `my-server` with your SSH alias:

```sh
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:9124:127.0.0.1:9123 my-server
```

**When you own the forward.** A manually forwarded loopback port looks exactly like a local daemon, so a host still configured as local may try to start a competing one when the tunnel is down. Set `EVENTMEM_NO_LOCAL_LAUNCH=1` in that host's environment (both the DSH adapter and the Hermes provider honor it); `mode: remote` / `tunnel: true` already skip launching without it.

**Verify the handoff:** record a distinctive result in DSH, recall it in a new Hermes session, then use `expand` on the returned ID to check the event's source and project. Try the reverse direction too. This is a suggested check, not a guarantee that a particular query will match.

## How it works and architecture

1. **Record.** An agent writes an event, or the adapter asks the host's auxiliary model to extract events at turn end. Long material such as logs can be attached as an artifact.
2. **Relate.** The worker selects candidate pairs. The daemon probes the ordered decision chain at the start of a pass, chooses the first available backend, and uses it for the whole pass. Managed local models, externally run services and remote endpoints can be combined. A failed pass does not advance the cursor or switch models midway; the next pass probes again.
3. **Recall.** FTS5 and optional local embeddings find relevant events, fused with weighted RRF (default `1.0` vector to `0.30` FTS): semantic ranking leads, while exact literal hits still count. Project skeletons prefer events that have not been superseded. When a hit is stale, recall resolves its `[current]` head to the hit's original RRF position and applies a soft penalty to the stale hit itself (six ranks back), so relevant history stays visible without low-relevance stale facts crowding the 12-item budget. Existing links can surface corrections and nearby context; `mem_recall`, `mem_neighbors` and `expand` let an agent search, follow links and read the source. Standing preferences and project notes are stored as Markdown, separate from the event rows in SQLite. The host can inject preferences as stable system context and project notes as turn-specific context.

Core (`eventmem_core`) owns storage, recall and relation logic. Hermes calls it locally; DSH uses the daemon's HTTP data plane (`/api/mem/*`), without opening SQLite. `shared/graph` and `shared/theme` supply the generated host console UI. In Hermes, Archive, Dreaming and Settings reach the daemon through the dashboard proxy, while the Star chart uses the current profile's database via its own dashboard API. A custom daemon target does not redirect the Hermes Star chart: keep them pointed at the same database.

The UI and model-facing strings can be localized. The stored/API values stay Chinese in both languages: kinds are `决定/尝试/结果/变更/教训` (decision, attempt, result, change, lesson); relations are `改变/否定/重复/因为/细化` (change, negate, repeat, because, refine).

**Security boundary.** Keep SQLite and its WAL on the database host's local disk, never on a network share. Run only one daemon per database. The daemon binds to loopback by default and refuses a non-loopback bind without a bearer token (`--token` or `--token-file`). With a token configured, API calls require it except for a minimal `/api/health` response; static console assets are public. POSTs with a foreign `Origin` are rejected; server-to-server calls without `Origin` are allowed. Enable a token on shared machines, keep the service on trusted loopback, and use SSH rather than exposing it on an untrusted network. Local storage does not mean all model calls are local: remote extraction and decision backends receive the text they are asked to process.

## Evaluation and recall tuning

These measurements cover offline retrieval and edge-aware evolution only. They do not measure end-to-end LLM answer accuracy or automatic event extraction quality. The dataset and model weights are not distributed with this repository.

On LoCoMo's official `observation` atomic facts (10 conversations, 1,982 scored questions; Reachable subset `N=1,296` excluding C5 adversarial questions), using the local `Qwen3-Embedding-0.6B` ONNX encoder and FTS5:

| Setting | Fuse@10 | InBlock-Hit / Full | AvgTok |
| --- | ---: | ---: | ---: |
| `fts_only` | 71.0% | 72.8% / 62.2% | 389 |
| `vec_only` | 86.5% | 88.1% / 76.5% | 394 |
| `hybrid_default` (`1.0 : 0.30`, 600 tok / 12 items) | 85.8% | 87.6% / 75.8% | 392 |
| `hybrid_wide` (2,000 tok / 24 items) | 85.8% | 92.4% / 82.2% | 734 |

Default `rrf_fts_weight` moved from `1.0` to `0.30` (vector weight stays `1.0`, so the ratio goes from `1.0 : 1.0` to `1.0 : 0.30`), lifting Fuse@10 by 1.3 pp overall (C1 +3.7 pp, C3 +6.3 pp) and InBlock-Full by 1.2 pp; `top_k=20` and the 600-token / 12-item budget stay (widening `top_k` to 40 lowered Fuse@10), while `hybrid_wide` shows the larger-budget gain at nearly twice the tokens.

On `conv-26`, after 1,550 judged pairs from the local 4B model, most of the five borderline change/negate samples below `margin=0.15` were refinements or parallel events, so the margin remains `0.15`. With `STALE_RANK_PENALTY = 6`, the edge-aware run stays at InBlock-Hit 86.78% / InBlock-Full 76.03%; resolved `[current]` hits rise from 20 to 35 questions while redundant stale hits fall from 40 to 13.

Reproduction and per-category tables: [`benchmarks/locomo/README.md`](benchmarks/locomo/README.md).

## Documentation

| Topic | Guide |
| --- | --- |
| Core, hosts and data flow | [Architecture](docs/architecture.md) |
| Console interaction and shared renderer | [Memory atlas](docs/graph-atlas.md) |
| Relation meanings, evidence and thresholds | [Relations](docs/relations.md) |
| Preview/apply, manual edits and historical limits | [Recalibration safety](docs/recalibration-safety.md) |
| Decision protocols, backend packs and models | [Backends](docs/backends.md) · [Example packs](examples/backends/) |
| Configuration layers, schedule and recall budgets | [Settings](docs/settings.md) |
| HTTP data plane, identity and authentication | [API](docs/api.md) |
| Host integration | [DSH adapter](adapters/dsh/README.md) · [MCP adapter](adapters/mcp/README.md) · [Hermes catalog provider](adapters/hermes-catalog/eventmem/README.md) · [Original adapter handoff (historical)](docs/ADAPTER-BRIEF.md) |
| Reproducible fixtures and what they measure | [Benchmarks](benchmarks/README.md) · [LoCoMo evaluation](benchmarks/locomo/README.md) |

[`adapters/mcp/`](adapters/mcp/README.md) is the generic client path: a thin stdio or Streamable HTTP proxy from Cursor, Claude Desktop, Gemini web and other MCP clients to the daemon. It never opens SQLite, supports a physical read-only mode, and has its own install and security guide in the [MCP adapter README](adapters/mcp/README.md).

<a id="limitations"></a>

## Limitations and design choices

- eventmem is for changing facts and project history. For a static document collection, ordinary RAG may be simpler. Existing chunks from other systems are not imported automatically, and an agent can choose the wrong project.
- Automatic judgement is fallible. The policy prefers to omit uncertain edges; fewer edges do not prove better accuracy. Measuring false positives and missed links requires human-labelled data. Search still works without edges but may not recognize the relationship between events.
- DSH's `evt_add` writes validated supplied `links` after the events; failures appear in `edge_errors` and do not roll back events. The worker and the graph's manual relation editor are separate paths.
- This is a personal project, not a hosted service or an immutable audit log. Events and relations can be edited or permanently deleted. Back up important data; interfaces and schema can change.

## Motivation

I built eventmem for my own agent on a mini PC without a GPU. Chunked recall kept returning paragraphs with outdated facts but no indication of what had changed. The agent had to guess, and sometimes repeated an old number as current. I wanted the change itself to be data: a relationship I could trace and correct instead of rediscovering it on every recall.

## Development and license

The [CI workflow](.github/workflows/tests.yml) runs `tests/test_*.py` with Python 3.11 and 3.12 on Ubuntu, checks the Hermes catalog copy, and runs a benchmark smoke test. A separate `mcp-adapter` job installs `adapters/mcp` and runs its three protocol test files on Python 3.11 and 3.12. On Ubuntu and Windows, Node 22 runs the DSH adapter and host contracts, plus selected front-end regressions in `tests/test_*.cjs` and `tests/test_dsh_front.mjs`: Archive/preferences, budgets, scheduling, workspace layout, and the Star chart's canvas, geometry, filters, selection, flight and themes. It also checks generated graph assets and adapter syntax. A Windows job checks the installer contract and parses the DSH package metadata.

`python benchmarks/run.py` is a model-free, network-free CI smoke test for literal recall ranking and a lexical relation baseline, not semantic recall or decision-model accuracy. For semantic recall and edge-aware ablations with the local 0.6B encoder and 4B decision model, see [`benchmarks/locomo/`](benchmarks/locomo/README.md). MIT; see [LICENSE](LICENSE). Third-party model weights are not bundled and have their own licenses.
