"""eventmem / Hermes — where the knobs come from.

The core owns defaults; Hermes owns a config file.  This module is the only place that
knows both, so ``plugins.entries.eventmem.settings`` becomes a :class:`CoreSettings`
with one rule: **a bad value never takes memory down** — it is reported and the default
(or the previous value) stays.

    plugins:
      entries:
        eventmem:
          settings:
            edges:
              margin: 0.15          # top1 must beat top2 by this much to write an edge
            recall:
              budget_tokens: 600
            decision:
              url: http://127.0.0.1:18090

Both nested and dotted (``edges.margin``) spellings work; see
``docs/settings.md`` for the full list.
"""

from __future__ import annotations

import logging
import tempfile
from urllib.parse import urlsplit
import os
from pathlib import Path
from typing import Any, Optional

from eventmem_core.i18n import set_language_provider
from eventmem_core.settings import CoreSettings, apply, describe, merge

logger = logging.getLogger(__name__)

__all__ = ["PLUGIN_ID", "DEFAULT_HOME", "db_path", "read_section", "build", "language",
           "install_language_provider", "describe", "settings_path", "read_overrides",
           "merge", "write_overrides", "FileStore"]

#: ``plugins.entries.<id>`` — the manifest name.  Nothing else in the adapter should
#: hardcode it.
PLUGIN_ID = "eventmem"
DEFAULT_HOME = Path.home() / ".hermes"
DB_SUBDIR = "eventmem"
DB_NAME = "events.db"

#: eventmem's own settings file: written by the GUI and by hand, read by the daemon and by
#: ``build``.  Never ``config.yaml`` — that one belongs to Hermes.
SETTINGS_FILE = "settings.yaml"


def hermes_home(home: Optional[str | Path] = None) -> Path:
    if home:
        return Path(home)
    try:
        from hermes_constants import get_hermes_home
    except ImportError:
        pass
    else:
        try:
            value = get_hermes_home()
        except Exception:  # noqa: BLE001 - worker/nightly must keep the env fallback
            value = None
        if value:
            return Path(value)
    return Path(os.environ.get("HERMES_HOME") or DEFAULT_HOME)


def db_path(home: Optional[str | Path] = None) -> str:
    """``<hermes_home>/eventmem/events.db`` — the one place the layout is decided."""
    return str(hermes_home(home) / DB_SUBDIR / DB_NAME)


def _yaml():
    """The YAML library to read and write settings with.

    Inside Hermes that is the host's own ``hermes_yaml`` (ruamel, YAML 1.1): it is public
    plugin API and always present, so the plugin must not require PyYAML on top of it.
    A standalone worker, the nightly CLI or a test process uses plain ``yaml`` when
    installed. If neither is initially available, the Hermes launcher can first load
    ``hermes_bootstrap`` to inject the host environment containing ``yaml``. ``None``
    means no parser is available, so the caller falls back to the host or defaults.
    """
    try:
        import hermes_yaml as yaml  # noqa: PLC0415 - host module, imported lazily

        return yaml
    except Exception:  # noqa: BLE001 - no host around
        pass
    try:
        import yaml  # noqa: PLC0415

        return yaml
    except Exception:  # noqa: BLE001 - not yet in the standalone environment
        pass
    try:
        import hermes_bootstrap  # noqa: F401, PLC0415 - inject host site-packages
        import yaml  # noqa: PLC0415

        return yaml
    except Exception:  # noqa: BLE001 - a truly bare interpreter
        return None


def _same_home(a: Path, b: Path) -> bool:
    try:
        return a.resolve() == b.resolve()
    except OSError:
        return False


def _load_config(home: Optional[str | Path] = None) -> dict:
    """The whole ``config.yaml`` as a dict; ``{}`` when it cannot be read."""
    path = hermes_home(home) / "config.yaml"
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return {}
    yaml = _yaml()
    if yaml is not None:
        try:
            data = yaml.safe_load(text)
            return data if isinstance(data, dict) else {}
        except Exception as exc:  # noqa: BLE001
            logger.warning("eventmem: cannot parse %s (%s); using defaults", path, exc)
            return {}
    # No YAML anywhere.  The host can still parse its own file; only trust it for the
    # home it actually runs on.
    try:
        from hermes_cli.config import load_config_readonly

        if _same_home(hermes_home(home), hermes_home(None)):
            data = load_config_readonly()
            return data if isinstance(data, dict) else {}
    except Exception:  # noqa: BLE001
        pass
    logger.warning("eventmem: no YAML parser available; cannot read %s, using defaults", path)
    return {}


def read_section(home: Optional[str | Path] = None) -> dict:
    """The plugin's settings subtree from ``config.yaml`` (empty when unset)."""
    data = _load_config(hermes_home(home))
    entry = ((data.get("plugins") or {}).get("entries") or {}).get(PLUGIN_ID) or {}
    if not isinstance(entry, dict):
        return {}
    # ``settings`` is current; ``config`` is the pre-0.2 spelling, kept readable.
    section = entry.get("settings")
    if isinstance(section, dict):
        return section
    legacy = entry.get("config")
    return legacy if isinstance(legacy, dict) else {}


def _host_language() -> str:
    """``agent.i18n.get_language()`` when a host is around, else ``""``."""
    try:
        from agent.i18n import get_language

        return str(get_language() or "")
    except Exception:  # noqa: BLE001 - worker, nightly, tests
        return ""


def language(home: Optional[str | Path] = None) -> str:
    """The display language of *home* (or of the running host when ``home`` is None).

    An explicit home wins over the host on purpose: the worker and the nightly CLI run
    outside any session, and a profile's ``config.yaml`` is the only truth there.  A
    value of ``auto``/``""`` is not a language — then (and only then) ask the host to
    resolve it, because only the host knows what ``auto`` meant.
    """
    base = hermes_home(home)
    try:
        override = str((read_overrides(base) or {}).get("language") or "").strip()
    except Exception:  # noqa: BLE001 - unreadable overrides fall through to host/config
        override = ""
    if override and override.lower() not in ("auto", "detect"):
        return override
    raw = ""
    if home is None:
        raw = _host_language()
        if raw:
            return raw
    data = _load_config(base)
    raw = str((data.get("display") or {}).get("language") or "").strip()
    if raw and raw.lower() not in ("auto", "detect"):
        return raw
    return _host_language()


def install_language_provider(home: Optional[str | Path] = None) -> None:
    """Resolve the active Hermes profile at each call when ``home`` is omitted."""
    explicit = hermes_home(home) if home is not None else None

    def provider() -> str:
        if explicit is not None:
            return language(explicit)
        try:
            from hermes_constants import get_hermes_home
            return language(get_hermes_home())
        except Exception:
            return language()

    set_language_provider(provider)


def _models_dir(base: Path) -> str:
    """ONNX 向量模型所在目录：优先 eventmem 自己的，退回旧的 ``localmem/models``。

    2026-11-14 之前这里直接写死 ``localmem/models``——那意味着删 localmem 插件时会把
    eventmem 的编码器一起删掉，而且没有任何报错（``encode()`` 静默返回 None、召回退 FTS）。
    模型必须归 eventmem 所有；legacy 分支只为还没搬家的老部署留着。
    """
    own = Path(base) / "eventmem" / "models"
    legacy = Path(base) / "localmem" / "models"
    if own.is_dir():
        return str(own)
    return str(legacy if legacy.is_dir() else own)


def build(home: Optional[str | Path] = None, *, db: Optional[str] = None,
          section: Optional[dict] = None, warn=None,
          strict: bool = False) -> CoreSettings:
    """Read the config and hand back a fully-defaulted :class:`CoreSettings`.

    Three layers, later wins: the defaults in this module → ``eventmem/settings.yaml``
    (GUI and hand edits) → ``config.yaml``'s ``plugins.entries.eventmem.settings`` (the
    host's explicit wiring).  *strict* refuses the first bad value, for the GUI's writer.
    """
    base = hermes_home(home)
    from dataclasses import replace

    from eventmem_core.settings import DecisionPolicy

    # Deployment defaults the old worker hardcoded: the model service can be started by
    # the worker when it is down, and the URL can be overridden per machine.  There is no
    # default start script — every deployment keeps it somewhere else — and the pack chain
    # never uses it.  Both are overridable from config afterwards (``apply`` runs below).
    decision = replace(
        DecisionPolicy(),
        url=os.environ.get("EVENTMEM_JEV_URL") or DecisionPolicy().url,
        start_script=os.environ.get("EVENTMEM_START_SCRIPT", ""),
        # 一个文件夹一个后端；GUI/手写都落在这里，链的顺序由 settings 的 backends 决定。
        packs_dir=str(Path(base) / "eventmem" / "backends"),
    )
    settings = CoreSettings(
        db_path=str(db) if db else db_path(base),
        language=language(base),
        models_root=_models_dir(base),
        decision=decision,
        front_memory_root=str(base / DB_SUBDIR / "front"),
    )
    overrides = read_overrides(base)
    if overrides:
        settings = apply(settings, overrides, warn=warn or _warn, strict=strict)
    raw = read_section(base) if section is None else section
    if raw:
        settings = apply(settings, raw, warn=warn or _warn, strict=strict)
    return settings


def _warn(message: str) -> None:
    logger.warning("eventmem: %s", message)


# --------------------------------------------------------------------------- settings.yaml

def settings_path(home: Optional[str | Path] = None) -> Path:
    """``<hermes_home>/eventmem/settings.yaml`` — eventmem's own file, not the host's."""
    return hermes_home(home) / DB_SUBDIR / SETTINGS_FILE


def read_overrides(home: Optional[str | Path] = None) -> dict:
    """The overrides on disk; ``{}`` when there is no file or it cannot be parsed."""
    path = settings_path(home)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError:
        return {}
    yaml = _yaml()
    if yaml is None:
        logger.warning("eventmem: 没有 YAML 解析器，忽略 %s", path)
        return {}
    try:
        data = yaml.safe_load(text)
    except Exception as exc:  # noqa: BLE001
        logger.warning("eventmem: %s 不是合法 YAML（%s），忽略这份文件", path, exc)
        return {}
    return data if isinstance(data, dict) else {}


_HEADER = "# eventmem 自己的设置：GUI 与手写读写同一份，改完 daemon 会重读，不用重启。\n"


def write_overrides(mapping: dict, home: Optional[str | Path] = None) -> Path:
    """Persist *mapping* as the whole ``settings.yaml`` (atomic write, comments preserved
    only in the header — a settings file has no hand comments to lose)."""
    path = settings_path(home)
    path.parent.mkdir(parents=True, exist_ok=True)
    yaml = _yaml()
    if yaml is None:
        raise RuntimeError("写 settings.yaml 需要 PyYAML（pip install pyyaml）")
    text = yaml.safe_dump(dict(mapping), allow_unicode=True, sort_keys=False,
                          default_flow_style=False)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=path.parent, prefix=f".{path.name}.", suffix=".tmp",
            delete=False, mode="w", encoding="utf-8",
        ) as fh:
            tmp_path = Path(fh.name)
            fh.write(_HEADER + text)
        try:
            os.chmod(tmp_path, 0o600)
        except OSError:
            pass
        os.replace(tmp_path, path)
        tmp_path = None
    finally:
        if tmp_path is not None:
            try:
                tmp_path.unlink()
            except OSError:
                pass
    return path


class FileStore:
    """``settings.yaml`` as the daemon sees it — ``path`` / ``read()`` / ``write()``.

    ``write`` validates the *merged* result strictly and only then touches the file, so a
    typo from the GUI is answered with a sentence and leaves the disk alone.
    """

    def __init__(self, home: Optional[str | Path] = None, *, db: Optional[str] = None,
                 section: Optional[dict] = None, warn=None, prefer_local_chain=False):
        self.prefer_local_chain = prefer_local_chain
        self.home = hermes_home(home)
        self.db = db
        self.section = section
        self.warn = warn

    @property
    def path(self) -> str:
        return str(settings_path(self.home))

    def read(self) -> dict:
        return read_overrides(self.home)

    def load(self) -> CoreSettings:
        current = build(self.home, db=self.db, section=self.section, warn=self.warn)
        if self.prefer_local_chain:
            # The daemon's UI owns this explicit list once settings.yaml sets it. Other
            # settings keep the legacy Hermes profile precedence; providers are unchanged.
            local = self.read()
            chain = local.get("decision.backends")
            if chain is None and isinstance(local.get("decision"), dict):
                chain = local["decision"].get("backends")
            if chain is not None:
                current = apply(current, {"decision.backends": chain}, warn=self.warn)
        return current

    def write(self, mapping) -> CoreSettings:
        if not isinstance(mapping, dict):
            raise ValueError("要一个 JSON 对象")
        merged = merge(self.read(), mapping)
        _carry_provider_keys(merged, self.load())
        clean = build(self.home, db=self.db, section={}, warn=None)
        apply(clean, merged, strict=True)      # raises ValueError; nothing written
        _strip_clear_flags(merged)
        write_overrides(merged, self.home)
        logger.info("eventmem: settings.yaml updated (%s)", ", ".join(sorted(mapping)))
        return self.load()


def _carry_provider_keys(merged: dict, current: CoreSettings) -> None:
    """Keep stored provider secrets when the GUI writes providers without ``api_key``.

    Config views expose ``has_api_key`` instead of the secret; an edit form cannot echo
    the key back.  When the provider's key environment variable did not change, a blank
    or omitted ``api_key`` means "keep the stored value".  Switching ``api_key_env``
    intentionally drops the old literal so the new environment variable can take over.
    """
    existing = {p.id: p for p in current.dreaming.providers if p.id}
    if not existing:
        return

    def fill(items: list) -> tuple[list, bool]:
        out: list = []
        changed = False
        for item in items:
            if isinstance(item, dict):
                provider = existing.get(str(item.get("id") or "").strip())
                clear = bool(item.get("clear_api_key"))
                if (not clear and provider is not None and provider.api_key
                        and not str(item.get("api_key") or "").strip()):
                    env_given = "api_key_env" in item
                    env = str(item.get("api_key_env") or "").strip() if env_given else None
                    url_given = "base_url" in item and str(item.get("base_url") or "").strip()
                    origin_changed = False
                    if url_given and provider.base_url:
                        old_u = urlsplit(str(provider.base_url).strip())
                        new_u = urlsplit(str(item.get("base_url") or "").strip())
                        origin_changed = (old_u.scheme.lower(), old_u.netloc.lower()) != (new_u.scheme.lower(), new_u.netloc.lower())
                    if not origin_changed and (env is None or env == provider.api_key_env):
                        item = {**item, "api_key": provider.api_key}
                        changed = True
            out.append(item)
        return out, changed

    dreaming = merged.get("dreaming")
    if isinstance(dreaming, dict):
        for name in ("providers", "profiles"):
            items = dreaming.get(name)
            if isinstance(items, list):
                replaced, changed = fill(items)
                if changed:
                    dreaming[name] = replaced
    for key in ("dreaming.providers", "dreaming.profiles"):
        items = merged.get(key)
        if isinstance(items, list):
            replaced, changed = fill(items)
            if changed:
                merged[key] = replaced


def _strip_clear_flags(merged: dict) -> None:
    """Remove the write-only ``clear_api_key`` control from persisted YAML."""
    def strip(items: list) -> list:
        return [{k: v for k, v in item.items() if k != "clear_api_key"}
                if isinstance(item, dict) else item for item in items]

    dreaming = merged.get("dreaming")
    if isinstance(dreaming, dict):
        for name in ("providers", "profiles"):
            if isinstance(dreaming.get(name), list):
                dreaming[name] = strip(dreaming[name])
    for key in ("dreaming.providers", "dreaming.profiles"):
        if isinstance(merged.get(key), list):
            merged[key] = strip(merged[key])
