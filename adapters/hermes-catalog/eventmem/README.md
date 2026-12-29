# eventmem for Hermes

An event-shaped local memory provider for Hermes. It stores decisions, results,
changes, attempts and lessons in SQLite, and can recall literal matches with
FTS5 or combine them with optional local ONNX or HTTP embeddings. Stored kinds
and relation names are Chinese. Memory is selective and recall is not guaranteed.

## Scope and setup

This catalog package contains the **memory provider only**; it does not install
the separately distributed eventmem daemon, relation worker, graph, management
console or desktop/dashboard plugins. To use those components, see the
[full project installation guide](https://github.com/wackyju2-beep/eventmem#readme).
Local writes and recall do not require the daemon.

When a provider session starts, it probes the local daemon on loopback (by default
`127.0.0.1:9123`). If the service is unavailable and a separately installed local
launcher exists, the provider may start it in the background with a 600-second
idle timeout; while the session is active it sends a health probe every 210
seconds. Set `EVENTMEM_NO_LOCAL_LAUNCH=1` to disable launching; a running local
service may still be probed. No daemon binary or model is downloaded by this
catalog package.

After installing this package, select it with Hermes' memory setup or set the
active profile's `config.yaml`:

```yaml
memory:
  provider: eventmem
```

Requires Hermes 0.23.1 or later and Python 3.11+ with SQLite FTS5 and its
trigram tokenizer. Start a new session (and restart Hermes if its dependency
environment changed). The default database is `<HERMES_HOME>/eventmem/events.db`. Keep backups; the
provider can create, modify and permanently delete events and artifacts there.
The provider reads the profile's `config.yaml` and its own
`eventmem/settings.yaml` for configuration. It may also read a legacy
`localmem/models` directory for an existing embedding model. Do not store secrets
in eventmem settings.

The eight provider tools are `evt_add`, `expand`, `mem_neighbors`, `mem_recall`,
`front_update`, `proj_add`, `proj_list`, and `evt_forget`. Use `front_update` to read or edit
`user-preferences`, or edit a project's `project-summary` (one nonempty line, at most 240
characters) or `project-context`. Unlike the full repository's symlink
installation, this catalog edition does not register tool-result middleware:
Hermes currently runs provider registration during availability discovery and
can otherwise leave duplicate reminders active even when a provider is not selected.
It also does not register an auxiliary task in the model picker. Advanced users
can set `auxiliary.eventmem_extract` manually in `config.yaml`; the extractor
passes a 60-second timeout explicitly. Relations are stored and recalled if present, but automatic relation building
requires the separately installed worker and configured decision backend.

For semantic recall, provide a compatible local ONNX embedding model, or
configure an OpenAI-compatible HTTP embedding endpoint. This package does not
download model weights. Without an available encoder, recall falls back to
literal search. See the [model configuration guide](https://github.com/wackyju2-beep/eventmem/blob/main/docs/backends.md),
noting the catalog-specific credential rules below.

## Privacy and security

- Event and artifact text is stored locally. The redactor is best effort, not
  a guarantee; avoid storing secrets and inspect important records. Manual tool
  writes may store text unchanged if the Hermes redactor is unavailable.
- If a substantive turn finishes without an event, eventmem asks Hermes' chosen
  auxiliary model to extract memories from excerpts of the user and assistant
  messages. This catalog edition applies Hermes' forced redactor to inputs and
  output and skips automatic extraction when that redactor fails; it cannot
  guarantee detection of every secret; redaction may retain partial token prefixes
  or suffixes. A remote model receives the redacted excerpts, which can still
  contain sensitive information and incur costs.
  Extraction can fail without writing a memory. No separate telemetry is sent.
- Local ONNX embeddings load model files from local directories. If explicitly
  configured to use an HTTP embedding endpoint, the service receives event text
  (including kind, project name, and optional user cue), query text, and active
  project names and summaries (`summary.md`); queries and events can contain
  sensitive, unredacted user input. Active projects' `context.md` stays local by
  default for HTTP encoders (local lexical matching still runs) and is only sent
  if `embedding.send_project_context: true` is explicitly set. A remote provider
  may retain the text or charge for requests. The endpoint and transport are
  user-configured; use HTTPS for an untrusted network. Catalog embedding URLs must
  use HTTP(S) without embedded credentials, query strings or fragments; use the
  profile-scoped key below instead of placing a key in a URL.
- This catalog provider obtains optional credentials through Hermes' active
  profile secret scope: `EVENTMEM_DAEMON_TOKEN` for a local daemon probe and
  `EVENTMEM_EMBEDDING_API_KEY` for HTTP embeddings. Set these through Hermes'
  secret configuration, not eventmem settings. The catalog version does not
  read `EVENTMEM_DAEMON_TOKEN_FILE` and does not accept `embedding.api_key` or
  arbitrary `embedding.api_key_env` settings. If the secret scope is unavailable,
  the provider does not contact the daemon or HTTP embedding service; local FTS
  recall remains available. An available scope with no key still permits an
  explicitly configured anonymous service. The standalone distribution's
  credential configuration is separate.
- The core includes an HTTP decision-model client used by relation-building code
  and the Dreaming model client used by the separately installed daemon's
  dreaming runner; this package does not install or start a relation worker,
  does not expose or start dreaming runs, and has no credential route for
  either client. The separately installed daemon may be probed, started and
  kept alive as described above.
- The separately installed daemon and console bind loopback by default and can
  require a bearer token (`--token` or `--token-file`); with a token set, every
  route except the minimal health probe needs it, and a non-loopback bind without
  a token is refused at startup. A POST that carries a foreign `Origin` is
  rejected, so a page on another site cannot write to it. There is no TLS and no
  per-user authorization: without a token any local process or user that can
  reach the port is trusted. Keep them on trusted loopback or behind a properly
  secured tunnel; do not expose them directly to an untrusted network. Use one
  daemon per database.
- Display language is read from the active profile at render time. In one process
  serving several profiles, without an ambient profile home, Hermes' own home
  getter falls back to the process home; only display strings are affected.
- The provider currently uses Hermes' auxiliary-client and language interfaces
  which are not all listed as stable public plugin APIs. A future Hermes release
  could require an adapter update.

This is community software, not an official Nous Research plugin. See the
[repository](https://github.com/wackyju2-beep/eventmem) for source, limitations,
settings and the MIT license.
