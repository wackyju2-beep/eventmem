#!/usr/bin/env python3
"""Generate the provider-only Hermes catalog copy from canonical sources.

The copy has its own relative core namespace and does not include worker, daemon,
model installer, or GUI. Run with --check in CI; run without it to regenerate.
The catalog manifest and any other adapter-level files are maintained separately.
"""
from __future__ import annotations

import argparse
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ADAPTER = ROOT / "adapters" / "hermes" / "eventmem"
CORE = ROOT / "core" / "eventmem_core"
DEST = ROOT / "adapters" / "hermes-catalog" / "eventmem"

ADAPTER_FILES = ("__init__.py", "extract.py", "host.py", "provider.py", "settings.py", "tools.py")
CORE_FILES = ("__init__.py", "core.py", "dream_llm.py", "dreaming.py", "embed.py", "extra_body.py", "front_memory.py", "graph_metadata.py", "i18n.py", "jev.py", "nightly.py",
              "providers.py", "recall.py", "schema.py", "settings.py", "store.py", "wakeup.py")


def _replace_exact(text: str, replacements: tuple[tuple[str, str], ...], *, context: str) -> str:
    for old, new in replacements:
        if text.count(old) != 1:
            raise ValueError(f"{context} no longer matches expected source")
        text = text.replace(old, new)
    return text


def _adapter_content(name: str) -> bytes:
    text = (ADAPTER / name).read_text(encoding="utf-8")
    if name == "__init__.py":
        start = text.index("#: When this package is a symlink")
        end = text.index("from eventmem_core.i18n import tr", start)
        text = text[:start] + text[end:]
        text = text.replace("import sys\n", "").replace("from pathlib import Path\n", "")
        start = text.index('from .middleware import (')
        end = text.index('\n)', start) + 2
        text = text[:start] + text[end:]
        for exported in ('    "MEMORY_HINT_EN",\n', '    "MEMORY_HINT_ZH",\n',
                         '    "is_state_changing",\n', '    "memory_hint",\n', '    "on_tool_result",\n'):
            text = text.replace(exported, '')
        text = text.replace('installs the memory provider, the tool-result middleware and the\n  auxiliary extraction task;', 'installs the memory provider;')
        text = text.replace('* ``middleware`` — "this changed state, write it down" after Hermes tool calls;\n', '')
        text = text.replace('"""Install the provider, the tool-execution middleware and the auxiliary task."""', '"""Install the memory provider without process-wide registrations."""')
        text = text.replace('* ``cli`` — the nightly pass and the resident worker, with the same settings.\n', '')
        text = text.replace(
            '# ``EventMemProvider`` is imported lazily: it subclasses ``agent.memory_provider``, and\n'
            '# the worker/nightly CLI (no host around) must be able to ``import eventmem.cli``.',
            '# ``EventMemProvider`` is imported lazily because it subclasses a Hermes host class.',
        )
        start = text.index('    register_middleware = getattr(ctx, "register_middleware", None)')
        text = text[:start] + (
            '    # Memory-provider discovery also calls register(), even when the provider is\n'
            '    # not active. Avoid registering process-wide middleware or auxiliary tasks\n'
            '    # here; repeated discovery would leak and duplicate those registrations.\n'
        )
        text = text.replace(
            "The memory logic itself (schema, store, recall, encoder, edges) lives in ``core/`` at the\n"
            "repository root and is imported as ``eventmem_core``; nothing here re-implements it.\n"
            "A second adapter (another agent harness) imports the same core and brings its own copy\n"
            "of the six modules above.",
            "This catalog copy includes the provider-only canonical core in a private namespace.\n"
            "The worker, daemon, model installer and GUI are not included in this copy.",
        )
    if name == "settings.py":
        start = text.index('def install_language_provider(')
        end = text.index('\n\ndef _models_dir(', start)
        text = (text[:start] +
                'def install_language_provider(home: Optional[str | Path] = None) -> None:\n'
                '    """Resolve the active Hermes profile at each call, never capture one home.\n\n'
                '    Hermes runs provider hooks under the caller profile context. When no context\n'
                '    is set, its getter deliberately falls back to the process home.\n'
                '    """\n'
                '    def provider() -> str:\n'
                '        try:\n'
                '            from hermes_constants import get_hermes_home\n'
                '            return language(get_hermes_home())\n'
                '        except Exception:\n'
                '            return language()\n\n'
                '    set_language_provider(provider)\n' + text[end:])
        text = _replace_exact(text, (
            (
                '        merged = merge(self.read(), mapping)\n'
                '        _carry_provider_keys(merged, self.load())\n'
                '        clean = build(self.home, db=self.db, section={}, warn=None)\n'
                '        apply(clean, merged, strict=True)      # raises ValueError; nothing written\n'
                '        _strip_clear_flags(merged)\n'
                '        write_overrides(merged, self.home)\n',
                '        merged = merge(self.read(), mapping)\n'
                '        clean = build(self.home, db=self.db, section={}, warn=None)\n'
                '        apply(clean, merged, strict=True)      # raises ValueError; nothing written\n'
                '        write_overrides(merged, self.home)\n',
            ),
        ), context="adapter settings security boundary")
        marker = '\n\ndef _carry_provider_keys('
        if text.count(marker) != 1:
            raise ValueError("adapter settings security boundary no longer matches expected source")
        tail = text[text.index(marker):]
        if tail.count('\ndef ') != 2 or '\ndef _strip_clear_flags(' not in tail:
            raise ValueError("adapter settings security boundary has unexpected trailing functions")
        text = text[:text.index(marker)].rstrip() + '\n'
        if "api_key" in text:
            raise ValueError("adapter settings security boundary still references api_key")
    if name == "provider.py":
        replacements = (
            (
                '            core.note_extract_failure(exc.reason, exc.detail,\n',
                '            core.note_extract_failure(exc.reason, "",\n',
            ),
            (
                'logger.warning("eventmem: auto-record failed (%s)", exc)',
                'logger.warning("eventmem: auto-record failed")',
            ),
            (
                'def _daemon_token() -> str:\n'
                '    path = os.environ.get("EVENTMEM_DAEMON_TOKEN_FILE", "").strip()\n'
                '    if path:\n'
                '        try:\n'
                '            with open(path, "r", encoding="utf-8-sig") as handle:\n'
                '                return handle.read().strip()\n'
                '        except OSError:\n'
                '            return ""\n'
                '    return os.environ.get("EVENTMEM_DAEMON_TOKEN", "").strip()\n',
                'def _daemon_token() -> str:\n'
                '    from agent.secret_scope import get_secret\n'
                '    raw = get_secret("EVENTMEM_DAEMON_TOKEN")\n'
                '    return raw.strip() if isinstance(raw, str) else ""\n',
            ),
            (
                '    headers = {"Accept": "application/json", "User-Agent": "eventmem-hermes/1"}\n'
                '    token = _daemon_token()\n'
                '    if token:\n'
                '        headers["Authorization"] = f"Bearer {token}"\n'
                '    return health_url, host, port, headers\n',
                '    headers = {"Accept": "application/json", "User-Agent": "eventmem-hermes/1"}\n'
                '    try:\n'
                '        token = _daemon_token()\n'
                '    except Exception as exc:  # noqa: BLE001 - fail closed on secret-scope errors\n'
                '        logger.debug("eventmem: daemon secret scope unavailable (%s)", type(exc).__name__)\n'
                '        return None\n'
                '    if token:\n'
                '        headers["Authorization"] = f"Bearer {token}"\n'
                '    return health_url, host, port, headers\n',
            ),
            (
                'def _build_daemon_env(root: Path, explicit_home: Optional[Path]) -> dict[str, str]:\n'
                '    env = dict(os.environ)\n'
                '    if not env.get("EVENTMEM_ROOT", "").strip():\n'
                '        env["EVENTMEM_ROOT"] = str(root)\n'
                '    if explicit_home is not None and not env.get("HERMES_HOME", "").strip():\n'
                '        env["HERMES_HOME"] = str(explicit_home)\n'
                '    if not env.get("PYTHONIOENCODING", "").strip():\n'
                '        env["PYTHONIOENCODING"] = "utf-8"\n'
                '    return env\n',
                '_DAEMON_ENV_ALLOWLIST = frozenset({\n'
                '    "PATH",\n'
                '    "HOME",\n'
                '    "USER",\n'
                '    "LOGNAME",\n'
                '    "SHELL",\n'
                '    "TZ",\n'
                '    "LANG",\n'
                '    "LC_ALL",\n'
                '    "LC_CTYPE",\n'
                '    "LC_MESSAGES",\n'
                '    "LANGUAGE",\n'
                '    "TMPDIR",\n'
                '    "TEMP",\n'
                '    "TMP",\n'
                '    "XDG_CONFIG_HOME",\n'
                '    "XDG_DATA_HOME",\n'
                '    "XDG_CACHE_HOME",\n'
                '    "XDG_RUNTIME_DIR",\n'
                '    "PYTHONIOENCODING",\n'
                '    "PYTHONUTF8",\n'
                '    "SSL_CERT_FILE",\n'
                '    "SSL_CERT_DIR",\n'
                '    "REQUESTS_CA_BUNDLE",\n'
                '    "SYSTEMROOT",\n'
                '    "WINDIR",\n'
                '    "COMSPEC",\n'
                '    "PATHEXT",\n'
                '    "USERPROFILE",\n'
                '    "HOMEDRIVE",\n'
                '    "HOMEPATH",\n'
                '    "APPDATA",\n'
                '    "LOCALAPPDATA",\n'
                '    "PROGRAMDATA",\n'
                '    "PROGRAMFILES",\n'
                '    "PROGRAMFILES(X86)",\n'
                '    "PROGRAMW6432",\n'
                '    "COMMONPROGRAMFILES",\n'
                '    "COMMONPROGRAMFILES(X86)",\n'
                '    "COMMONPROGRAMW6432",\n'
                '    "NUMBER_OF_PROCESSORS",\n'
                '    "PROCESSOR_ARCHITECTURE",\n'
                '    "OS",\n'
                '    "SYSTEMDRIVE",\n'
                '})\n'
                '\n'
                '\n'
                'def _build_daemon_env(root: Path, explicit_home: Optional[Path]) -> dict[str, str]:\n'
                '    env = {k: os.environ[k] for k in os.environ if k.upper() in _DAEMON_ENV_ALLOWLIST}\n'
                '    env["EVENTMEM_ROOT"] = str(root)\n'
                '    raw_home = (\n'
                '        str(explicit_home).strip()\n'
                '        if explicit_home is not None\n'
                '        else os.environ.get("HERMES_HOME", "").strip()\n'
                '    )\n'
                '    if raw_home and not _UNSAFE_POSIX_CHARS.search(raw_home):\n'
                '        env["HERMES_HOME"] = str(Path(raw_home).expanduser().resolve())\n'
                '    if not any(k.upper() == "PYTHONIOENCODING" and v.strip() for k, v in env.items()):\n'
                '        env["PYTHONIOENCODING"] = "utf-8"\n'
                '    return env\n',
            ),
        )
        text = _replace_exact(text, replacements, context="provider security boundary")
        if "EVENTMEM_DAEMON_TOKEN_FILE" in text or "dict(os.environ)" in text:
            raise ValueError("provider security boundary still contains unsafe env/token fallback")
        if text.count('get_secret("EVENTMEM_DAEMON_TOKEN")') != 1:
            raise ValueError("provider security boundary missing secret_scope token lookup")
    if name == "extract.py":
        replacements = (
            ('logger.warning("eventmem: extraction call failed (%s)", exc)',
             'logger.warning("eventmem: extraction call failed")'),
            ('raise ExtractError(CALL_FAILED, f"{type(exc).__name__}: {exc}") from exc',
             'raise ExtractError(CALL_FAILED) from None'),
            ('raise ExtractError(UNPARSABLE, squash(raw if isinstance(raw, str) else str(raw), 300))',
             'raise ExtractError(UNPARSABLE)'),
        )
        for old, new in replacements:
            if text.count(old) != 1:
                raise ValueError("extract security boundary no longer matches expected source")
            text = text.replace(old, new)
        if 'parsed = parse_events(raw, kinds, limit) if isinstance(raw, str) else None' not in text:
            raise ValueError("extract security boundary missing str guard")
    # These imports must remain relative even when Hermes loads the plugin under a
    # generated namespaced package name. Do not mutate sys.path or sys.modules.
    text = re.sub(r"(?m)^(\s*)from eventmem_core(?=\.| import )", r"\1from .eventmem_core", text)
    text = re.sub(r"(?m)^(\s*)import eventmem_core\.store(?=\s|$)",
                  r"\1from .eventmem_core import store", text)
    if re.search(r"(?m)^\s*(?:from|import) eventmem_core(?:\.|\s)", text):
        raise ValueError(f"unhandled absolute core import in {name}")
    return text.encode("utf-8")


def _core_content(name: str) -> bytes:
    path = CORE / name
    if name not in ("settings.py", "embed.py", "dream_llm.py"):
        return path.read_bytes()
    text = path.read_text(encoding="utf-8")
    if name == "dream_llm.py":
        replacements = (
            (
                'import json\nimport os\nimport time\n',
                'import json\nimport time\n',
            ),
            (
                'def _api_key(config: DreamingLLM) -> str:\n'
                '    direct = str(getattr(config, "api_key", "") or "").strip()\n'
                '    if direct:\n'
                '        return direct\n'
                '    env = str(getattr(config, "api_key_env", "") or "").strip()\n'
                '    return os.environ.get(env, "").strip() if env else ""\n',
                'def _credential(config: DreamingLLM) -> str:\n'
                '    """The catalog provider-only build has no Dreaming credential route."""\n'
                '    return ""\n',
            ),
            (
                '    key = _api_key(config)\n',
                '    key = _credential(config)\n',
            ),
        )
        text = _replace_exact(text, replacements, context="core dream_llm security boundary")
        if "api_key" in text:
            raise ValueError("core dream_llm security boundary still references api_key")
        if text.count("_credential(") != 2:
            raise ValueError("core dream_llm security boundary missing credential stub")
        if re.search(r"\bos\.", text):
            raise ValueError("core dream_llm security boundary still reads os.environ")
    if name == "settings.py":
        replacements = (
            (
                'from dataclasses import dataclass, field, fields, is_dataclass\n'
                'import math\n'
                'from typing import Any, Mapping, Optional\n'
                'from urllib.parse import urlsplit\n\n'
                'from .extra_body import validate_extra_body\n\n'
                '__all__ = [\n'
                '    "KINDS",\n'
                '    "RELS",\n'
                '    "EdgePolicy",\n'
                '    "DecisionPolicy",\n'
                '    "RecallPolicy",\n'
                '    "RECALL_PRESETS",\n'
                '    "recall_preset_name",\n'
                '    "EmbeddingPolicy",\n'
                '    "DREAM_PROTOCOLS",\n'
                '    "DREAM_EFFORTS",\n'
                '    "DREAM_DEFAULT_PATHS",\n'
                '    "DreamingProvider",\n'
                '    "DreamingLLM",\n'
                '    "DreamingPolicy",\n'
                '    "CoreSettings",\n'
                '    "DEFAULT_SETTINGS",\n'
                '    "apply",\n'
                '    "coerce",\n'
                '    "resolve_dreaming_llm",\n'
                '    "resolve_deep_run_llm",\n'
                '    "dreaming_path",\n'
                '    "find_dreaming_provider",\n'
                ']\n',
                'from dataclasses import dataclass, field, fields, is_dataclass\n'
                'import math\n'
                'import re\n'
                'from typing import Any, Mapping, Optional\n'
                'from urllib.parse import urlsplit, urlunsplit\n\n'
                'from .extra_body import validate_extra_body\n\n'
                '__all__ = [\n'
                '    "KINDS",\n'
                '    "RELS",\n'
                '    "EdgePolicy",\n'
                '    "DecisionPolicy",\n'
                '    "RecallPolicy",\n'
                '    "RECALL_PRESETS",\n'
                '    "recall_preset_name",\n'
                '    "EmbeddingPolicy",\n'
                '    "DREAM_PROTOCOLS",\n'
                '    "DREAM_EFFORTS",\n'
                '    "DREAM_DEFAULT_PATHS",\n'
                '    "DreamingProvider",\n'
                '    "DreamingLLM",\n'
                '    "DreamingPolicy",\n'
                '    "CoreSettings",\n'
                '    "DEFAULT_SETTINGS",\n'
                '    "apply",\n'
                '    "coerce",\n'
                '    "resolve_dreaming_llm",\n'
                '    "resolve_deep_run_llm",\n'
                '    "dreaming_path",\n'
                '    "find_dreaming_provider",\n'
                '    "validate_openai_endpoint",\n'
                ']\n',
            ),
            (
                '    # HTTP-only fields (used when backend == "openai")\n'
                '    base_url: str = ""\n'
                '    endpoint_path: str = "/v1/embeddings"\n'
                '    api_key: str = ""\n'
                '    api_key_env: str = ""\n'
                '    timeout: float = 30.0\n'
                '    send_dimensions: bool = False\n',
                '    # HTTP-only fields (used when backend == "openai")\n'
                '    base_url: str = ""\n'
                '    endpoint_path: str = "/v1/embeddings"\n'
                '    timeout: float = 30.0\n'
                '    send_dimensions: bool = False\n',
            ),
            (
                '    Active selections (``dreaming.llm`` / ``dreaming.deep_llm``) reference one by\n'
                '    ``provider_id``; the connection fields and default parameters below are used for\n'
                '    that selection.  ``api_key`` is write-only: config views expose ``has_api_key``\n'
                '    instead of the secret.\n'
                '    """\n\n'
                '    id: str = ""\n'
                '    name: str = ""\n'
                '    protocol: str = "openai-chat"\n'
                '    base_url: str = ""\n'
                '    path: str = ""\n'
                '    api_key: str = ""\n'
                '    api_key_env: str = ""\n'
                '    models: tuple[str, ...] = ()\n',
                '    Active selections (``dreaming.llm`` / ``dreaming.deep_llm``) reference one by\n'
                '    ``provider_id``; the connection fields and default parameters below are used for\n'
                '    that selection.\n'
                '    """\n\n'
                '    id: str = ""\n'
                '    name: str = ""\n'
                '    protocol: str = "openai-chat"\n'
                '    base_url: str = ""\n'
                '    path: str = ""\n'
                '    models: tuple[str, ...] = ()\n',
            ),
            (
                '    #: Empty means the protocol\'s canonical path (see ``DREAM_DEFAULT_PATHS``).\n'
                '    path: str = ""\n'
                '    model: str = ""\n'
                '    api_key: str = ""\n'
                '    api_key_env: str = ""\n'
                '    reasoning_effort: str = ""\n',
                '    #: Empty means the protocol\'s canonical path (see ``DREAM_DEFAULT_PATHS``).\n'
                '    path: str = ""\n'
                '    model: str = ""\n'
                '    reasoning_effort: str = ""\n',
            ),
            (
                '        model=configured.model or (provider.models[0] if provider.models else ""),\n'
                '        api_key=provider.api_key,\n'
                '        api_key_env=provider.api_key_env,\n'
                '        reasoning_effort=configured.reasoning_effort or provider.reasoning_effort,\n',
                '        model=configured.model or (provider.models[0] if provider.models else ""),\n'
                '        reasoning_effort=configured.reasoning_effort or provider.reasoning_effort,\n',
            ),
            (
                '            model=model or (chosen.models[0] if chosen.models else base.model),\n'
                '            api_key=chosen.api_key,\n'
                '            api_key_env=chosen.api_key_env,\n'
                '            reasoning_effort=chosen_effort,\n',
                '            model=model or (chosen.models[0] if chosen.models else base.model),\n'
                '            reasoning_effort=chosen_effort,\n',
            ),
            (
                """def _provider_from(raw: Any, existing: Optional[DreamingProvider], label: str,
                   emit) -> Optional[DreamingProvider]:
    if not isinstance(raw, Mapping):
        emit(f"{label} 必须是对象")
        return None
    types = _field_types(DreamingProvider)
    # Start from the current provider so partial updates keep untouched fields (and an
    # omitted / blank api_key keeps the stored secret).
    changes: dict[str, Any] = (
        {f.name: getattr(existing, f.name) for f in fields(DreamingProvider)}
        if existing is not None else {}
    )
    clear_key = False
    for key, value in raw.items():
        if key == "has_api_key":  # read-only hint injected by config_view
            continue
        if key == "clear_api_key":
            if not isinstance(value, bool):
                emit(f"{label}.clear_api_key 必须是布尔值")
                return None
            clear_key = value
            continue
        if key == "models":
            try:
                changes["models"] = _as_models(value)
            except (TypeError, ValueError) as exc:
                emit(f"{label}.models={value!r} 无法解析（{exc}）")
                return None
            continue
        if key == "extra_body":
            try:
                changes["extra_body"] = validate_extra_body(value, f"{label}.extra_body")
            except ValueError as exc:
                emit(f"{label}: {exc}")
                return None
            continue
        if key not in types:
            emit(f"未知配置项 {label}.{key}（已忽略）")
            return None
        if key == "api_key":
            # UI config views never echo the secret; blank / omitted means "keep existing".
            if clear_key or value is None or not str(value).strip():
                continue
            changes["api_key"] = str(value)
            continue
        if key == "reasoning_effort":
            effort = _as_effort(value)
            if not _effort_ok(effort):
                emit(f"{label}.reasoning_effort={value!r} 不可识别")
                return None
            changes[key] = effort
            continue
        try:
            changes[key] = coerce(types[key], value)
        except (TypeError, ValueError) as exc:
            emit(f"{label}.{key}={value!r} 无法解析（{exc}）")
            return None
    if clear_key:
        changes["api_key"] = ""
    elif "api_key" not in changes:
        changes["api_key"] = existing.api_key if existing is not None else ""
    if not str(changes.get("name", "")).strip():
        changes["name"] = str(changes.get("id") or (existing.name if existing else "")).strip()
    try:
        provider = DreamingProvider(**changes)
    except TypeError as exc:
        emit(f"{label} 无法构造（{exc}）")
        return None
    return provider if _validate(provider, label, emit) else None
""",
                """def _provider_from(raw: Any, existing: Optional[DreamingProvider], label: str,
                   emit) -> Optional[DreamingProvider]:
    if not isinstance(raw, Mapping):
        emit(f"{label} 必须是对象")
        return None
    types = _field_types(DreamingProvider)
    # Start from the current provider so partial updates keep untouched fields.
    changes: dict[str, Any] = (
        {f.name: getattr(existing, f.name) for f in fields(DreamingProvider)}
        if existing is not None else {}
    )
    for key, value in raw.items():
        if key.startswith("has_") or key.startswith("clear_"):
            # UI-only control hints; the Hermes adapter resolves credentials separately.
            continue
        if key == "models":
            try:
                changes["models"] = _as_models(value)
            except (TypeError, ValueError) as exc:
                emit(f"{label}.models={value!r} 无法解析（{exc}）")
                return None
            continue
        if key == "extra_body":
            try:
                changes["extra_body"] = validate_extra_body(value, f"{label}.extra_body")
            except ValueError as exc:
                emit(f"{label}: {exc}")
                return None
            continue
        if key not in types:
            emit(f"未知配置项 {label}.{key}（已忽略）")
            return None
        if key == "reasoning_effort":
            effort = _as_effort(value)
            if not _effort_ok(effort):
                emit(f"{label}.reasoning_effort={value!r} 不可识别")
                return None
            changes[key] = effort
            continue
        try:
            changes[key] = coerce(types[key], value)
        except (TypeError, ValueError) as exc:
            emit(f"{label}.{key}={value!r} 无法解析（{exc}）")
            return None
    if not str(changes.get("name", "")).strip():
        changes["name"] = str(changes.get("id") or (existing.name if existing else "")).strip()
    try:
        provider = DreamingProvider(**changes)
    except TypeError as exc:
        emit(f"{label} 无法构造（{exc}）")
        return None
    return provider if _validate(provider, label, emit) else None
""",
            ),
            (
                '    endpoint_keys = {"provider_id", "protocol", "base_url", "path", "api_key", "api_key_env"}\n',
                '    endpoint_keys = {"provider_id", "protocol", "base_url", "path"}\n',
            ),
            (
                '# --------------------------------------------------------------------------- validation\n\n'
                'def _validate(policy: Any, name: str, warn) -> None:\n',
                '# --------------------------------------------------------------------------- validation\n\n'
                '_CONTROL_CHARS_RE = re.compile(r"[\\x00-\\x1f\\x7f-\\x9f\\u2028\\u2029]")\n\n\n'
                'def validate_openai_endpoint(base_url: Any, endpoint_path: Any = "/v1/embeddings") -> tuple[str, str]:\n'
                '    """Validate and normalize OpenAI HTTP embedding endpoint fields without echoing secrets."""\n'
                '    if not isinstance(base_url, str):\n'
                '        raise ValueError("base_url must be a string")\n'
                '    if _CONTROL_CHARS_RE.search(base_url):\n'
                '        raise ValueError("base_url contains control characters")\n'
                '    cleaned_base = base_url.strip()\n'
                '    if not cleaned_base:\n'
                '        raise ValueError("base_url is empty")\n'
                '    if any(ch.isspace() for ch in cleaned_base):\n'
                '        raise ValueError("base_url contains whitespace")\n'
                '    if "?" in cleaned_base or "#" in cleaned_base:\n'
                '        raise ValueError("base_url must not contain query or fragment")\n'
                '    try:\n'
                '        parsed_base = urlsplit(cleaned_base)\n'
                '    except ValueError:\n'
                '        raise ValueError("base_url is invalid") from None\n'
                '    if parsed_base.scheme not in ("http", "https"):\n'
                '        raise ValueError("base_url must use http or https")\n'
                '    if parsed_base.username is not None or parsed_base.password is not None or "@" in parsed_base.netloc:\n'
                '        raise ValueError("base_url must not contain userinfo")\n'
                '    if not parsed_base.hostname:\n'
                '        raise ValueError("base_url must include a hostname")\n'
                '    if parsed_base.netloc.endswith(":"):\n'
                '        raise ValueError("base_url has an invalid port")\n'
                '    try:\n'
                '        port = parsed_base.port\n'
                '    except ValueError:\n'
                '        raise ValueError("base_url has an invalid port") from None\n'
                '    if port is not None and not (1 <= port <= 65535):\n'
                '        raise ValueError("base_url has an invalid port")\n'
                '    if parsed_base.query or parsed_base.fragment:\n'
                '        raise ValueError("base_url must not contain query or fragment")\n'
                '    normalized_base = urlunsplit(\n'
                '        (parsed_base.scheme, parsed_base.netloc, parsed_base.path.rstrip("/"), "", "")\n'
                '    )\n\n'
                '    if not isinstance(endpoint_path, str):\n'
                '        raise ValueError("endpoint_path must be a string")\n'
                '    if _CONTROL_CHARS_RE.search(endpoint_path):\n'
                '        raise ValueError("endpoint_path contains control characters")\n'
                '    cleaned_path = endpoint_path.strip()\n'
                '    if not cleaned_path:\n'
                '        raise ValueError("endpoint_path is empty")\n'
                '    if any(ch.isspace() for ch in cleaned_path):\n'
                '        raise ValueError("endpoint_path contains whitespace")\n'
                '    if "?" in cleaned_path or "#" in cleaned_path:\n'
                '        raise ValueError("endpoint_path must not contain query or fragment")\n'
                '    if cleaned_path.startswith("//"):\n'
                '        raise ValueError("endpoint_path must not contain scheme or netloc")\n'
                '    try:\n'
                '        parsed_path = urlsplit(cleaned_path)\n'
                '    except ValueError:\n'
                '        raise ValueError("endpoint_path is invalid") from None\n'
                '    if parsed_path.scheme or parsed_path.netloc:\n'
                '        raise ValueError("endpoint_path must not contain scheme or netloc")\n'
                '    if parsed_path.query or parsed_path.fragment:\n'
                '        raise ValueError("endpoint_path must not contain query or fragment")\n'
                '    normalized_path = cleaned_path if cleaned_path.startswith("/") else "/" + cleaned_path\n'
                '    try:\n'
                '        recheck_path = urlsplit(normalized_path)\n'
                '    except ValueError:\n'
                '        raise ValueError("endpoint_path is invalid") from None\n'
                '    if recheck_path.scheme or recheck_path.netloc or recheck_path.query or recheck_path.fragment:\n'
                '        raise ValueError("endpoint_path is invalid")\n'
                '    return normalized_base, normalized_path\n\n\n'
                'def _validate(policy: Any, name: str, warn) -> None:\n',
            ),
            (
                '        if policy.backend == "openai":\n'
                '            if not str(policy.base_url).strip():\n'
                '                warn(f"{name}.base_url 在 backend=openai 时不能为空；用默认值")\n'
                '                return False\n'
                '            if not str(policy.endpoint_path).strip():\n'
                '                warn(f"{name}.endpoint_path 在 backend=openai 时不能为空；用默认值")\n'
                '                return False\n',
                '        if policy.backend == "openai":\n'
                '            try:\n'
                '                validate_openai_endpoint(policy.base_url, policy.endpoint_path)\n'
                '            except ValueError as exc:\n'
                '                warn(f"{name} HTTP 配置无效（{exc}）；用默认值")\n'
                '                return False\n',
            ),
        )
        text = _replace_exact(text, replacements, context="core settings security boundary")
        if "api_key" in text:
            raise ValueError("core settings security boundary still references api_key")
        if "validate_openai_endpoint" not in text:
            raise ValueError("core settings security boundary missing validate_openai_endpoint")
    if name == "embed.py":
        replacements = (
            (
                'from pathlib import Path\n'
                'from typing import Any\n\n'
                'from .settings import EmbeddingPolicy\n',
                'from dataclasses import replace\n'
                'from pathlib import Path\n'
                'from typing import Any\n\n'
                'from .settings import EmbeddingPolicy, validate_openai_endpoint\n',
            ),
            (
                '    def __init__(self, policy: EmbeddingPolicy) -> None:\n'
                '        self._policy = policy\n'
                '        self._base_url = str(policy.base_url or "").strip().rstrip("/")\n'
                '        path = str(policy.endpoint_path or "/v1/embeddings").strip() or "/v1/embeddings"\n'
                '        self._endpoint_path = path if path.startswith("/") else "/" + path\n'
                '        self._model = str(policy.model or "").strip()\n'
                '        self._dim = max(0, int(policy.dim))\n'
                '        self._query_prefix = policy.query_prefix\n'
                '        self._doc_prefix = policy.doc_prefix\n'
                '        self._normalize = bool(policy.normalize)\n'
                '        self._api_key = str(policy.api_key or "")\n'
                '        self._api_key_env = str(policy.api_key_env or "").strip()\n'
                '        self._timeout = float(policy.timeout) if policy.timeout and policy.timeout > 0 else 30.0\n'
                '        self._send_dimensions = bool(policy.send_dimensions)\n'
                '        self._send_project_context = bool(getattr(policy, "send_project_context", False))\n'
                '        self._error = ""\n'
                '        self._actual_dim = 0\n\n'
                '    def _key(self) -> str:\n'
                '        if self._api_key_env:\n'
                '            val = os.environ.get(self._api_key_env, "")\n'
                '            if val:\n'
                '                return val\n'
                '        return self._api_key\n\n'
                '    def _effective_query_prefix(self) -> str:\n'
                '        if self._query_prefix == "auto":\n'
                '            return ""\n'
                '        return self._query_prefix\n\n'
                '    def _effective_doc_prefix(self) -> str:\n'
                '        return self._doc_prefix\n\n'
                '    def available(self) -> bool:\n'
                '        if not self._base_url:\n'
                '            self._error = "base_url is empty"\n'
                '            return False\n'
                '        self._error = ""\n'
                '        return True\n\n'
                '    def reason(self) -> str:\n'
                '        if self.available():\n'
                '            return ""\n'
                '        return self._error or "encoder unavailable"\n\n'
                '    def load(self) -> bool:\n'
                '        return self.available()\n\n'
                '    def reset(self) -> None:\n'
                '        self._error = ""\n'
                '        self._actual_dim = 0\n',
                '    def __init__(self, policy: EmbeddingPolicy) -> None:\n'
                '        self._base_url = ""\n'
                '        self._endpoint_path = ""\n'
                '        self._validation_error = ""\n'
                '        try:\n'
                '            self._base_url, self._endpoint_path = validate_openai_endpoint(\n'
                '                policy.base_url, policy.endpoint_path\n'
                '            )\n'
                '            self._policy = replace(policy, base_url=self._base_url, endpoint_path=self._endpoint_path)\n'
                '        except ValueError as exc:\n'
                '            self._base_url = ""\n'
                '            self._endpoint_path = ""\n'
                '            self._validation_error = str(exc) or "invalid embedding endpoint"\n'
                '            self._policy = replace(policy, base_url="", endpoint_path="")\n'
                '        self._model = str(policy.model or "").strip()\n'
                '        self._dim = max(0, int(policy.dim))\n'
                '        self._query_prefix = policy.query_prefix\n'
                '        self._doc_prefix = policy.doc_prefix\n'
                '        self._normalize = bool(policy.normalize)\n'
                '        self._timeout = (\n'
                '            float(policy.timeout)\n'
                '            if policy.timeout and math.isfinite(policy.timeout) and policy.timeout > 0\n'
                '            else 30.0\n'
                '        )\n'
                '        self._send_dimensions = bool(policy.send_dimensions)\n'
                '        self._send_project_context = bool(getattr(policy, "send_project_context", False))\n'
                '        self._error = self._validation_error\n'
                '        self._actual_dim = 0\n\n'
                '    def _key(self) -> str:\n'
                '        from agent.secret_scope import get_secret\n'
                '        raw = get_secret("EVENTMEM_EMBEDDING_API_KEY")\n'
                '        return raw.strip() if isinstance(raw, str) else ""\n\n'
                '    def _effective_query_prefix(self) -> str:\n'
                '        if self._query_prefix == "auto":\n'
                '            return ""\n'
                '        return self._query_prefix\n\n'
                '    def _effective_doc_prefix(self) -> str:\n'
                '        return self._doc_prefix\n\n'
                '    def available(self) -> bool:\n'
                '        if self._validation_error:\n'
                '            self._error = self._validation_error\n'
                '            return False\n'
                '        if not self._base_url:\n'
                '            self._error = "base_url is empty"\n'
                '            return False\n'
                '        self._error = ""\n'
                '        return True\n\n'
                '    def reason(self) -> str:\n'
                '        if self.available():\n'
                '            return ""\n'
                '        return self._error or "encoder unavailable"\n\n'
                '    def load(self) -> bool:\n'
                '        return self.available()\n\n'
                '    def reset(self) -> None:\n'
                '        self._error = self._validation_error\n'
                '        self._actual_dim = 0\n',
            ),
            (
                '            headers = {"Content-Type": "application/json", "Accept": "application/json"}\n'
                '            key = self._key()\n'
                '            if key:\n'
                '                headers["Authorization"] = f"Bearer {key}"\n',
                '            headers = {"Content-Type": "application/json", "Accept": "application/json"}\n'
                '            try:\n'
                '                key = self._key()\n'
                '            except Exception as exc:  # noqa: BLE001 - fail closed on secret-scope errors\n'
                '                self._error = f"secret scope unavailable ({type(exc).__name__})"\n'
                '                logger.warning("eventmem: HTTP embedding failed: %s", self._error)\n'
                '                return None\n'
                '            if key:\n'
                '                headers["Authorization"] = f"Bearer {key}"\n',
            ),
            (
                '        except urllib.error.HTTPError as exc:\n'
                '            self._error = f"HTTP {exc.code}"\n'
                '            logger.warning("eventmem: HTTP embedding failed: %s", self._error)\n'
                '            return None\n'
                '        except Exception as exc:  # noqa: BLE001\n'
                '            self._error = f"{type(exc).__name__}: {exc}"\n'
                '            logger.warning("eventmem: HTTP embedding failed: %s", self._error)\n'
                '            return None\n',
                '        except urllib.error.HTTPError as exc:\n'
                '            self._error = f"HTTP {int(exc.code)}" if isinstance(exc.code, int) else "HTTPError"\n'
                '            logger.warning("eventmem: HTTP embedding failed: %s", self._error)\n'
                '            return None\n'
                '        except Exception as exc:  # noqa: BLE001\n'
                '            self._error = type(exc).__name__\n'
                '            logger.warning("eventmem: HTTP embedding failed: %s", self._error)\n'
                '            return None\n',
            ),
        )
        text = _replace_exact(text, replacements, context="core embed security boundary")
        if "api_key" in text:
            raise ValueError("core embed security boundary still references api_key")
        if text.count('get_secret("EVENTMEM_EMBEDDING_API_KEY")') != 1:
            raise ValueError("core embed security boundary missing secret_scope key lookup")
        if text.count("validate_openai_endpoint(") != 1:
            raise ValueError("core embed security boundary missing validate_openai_endpoint")
    return text.encode("utf-8")


def expected_files() -> dict[Path, bytes]:
    result = {Path(name): _adapter_content(name) for name in ADAPTER_FILES}
    result.update({Path("eventmem_core") / name: _core_content(name) for name in CORE_FILES})
    return result


def check(dest: Path = DEST) -> list[str]:
    expected = expected_files()
    problems = []
    for relative, contents in expected.items():
        path = dest / relative
        if not path.is_file():
            problems.append(f"missing: {relative.as_posix()}")
        elif path.read_bytes() != contents:
            problems.append(f"different: {relative.as_posix()}")
    # Only generated Python entrypoints are permitted at the plugin root.
    if dest.exists():
        for path in dest.glob("*.py"):
            if path.name not in ADAPTER_FILES:
                problems.append(f"extra: {path.name}")
    core = dest / "eventmem_core"
    if core.exists():
        for path in core.rglob("*"):
            if "__pycache__" in path.parts or path.suffix in (".pyc", ".pyo"):
                continue
            if path.is_file() and path.relative_to(dest) not in expected:
                problems.append(f"extra: {path.relative_to(dest).as_posix()}")
    return sorted(problems)


def sync(dest: Path = DEST) -> None:
    """Regenerate owned files without deleting any unexpected files."""
    expected = expected_files()
    # Unexpected files in the generated core are reported by check(), not deleted.
    # Adapter-level manifest, documentation and other files are not owned here.
    for relative, contents in expected.items():
        target = dest / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(contents)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="report drift without writing")
    args = parser.parse_args()
    if not args.check:
        sync()
    problems = check()
    for problem in problems:
        print(problem)
    if problems:
        return 1
    print("Hermes catalog provider copy matches canonical sources")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
