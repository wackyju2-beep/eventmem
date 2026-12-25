"""File-backed settings for the standalone service and its model CLI."""

from __future__ import annotations

import os
import tempfile
from dataclasses import replace
from pathlib import Path
from urllib.parse import urlsplit

from .settings import CoreSettings, DecisionPolicy, apply, merge


def default_root() -> str:
    home = Path(os.environ.get("HERMES_HOME") or Path.home() / ".hermes")
    return os.environ.get("EVENTMEM_ROOT") or str(home / "eventmem")


class SettingsFile:
    """The same hand-editable settings.yaml layout used by the Hermes adapter."""

    def __init__(self, root: str | Path, *, db: str = "") -> None:
        base = Path(root).expanduser().resolve()
        self.path = str(base / "settings.yaml")
        self.db = db
        self.defaults = CoreSettings(
            db_path=str(base / "events.db"), models_root=str(base / "models"),
            front_memory_root=str(base / "front"),
            decision=replace(DecisionPolicy(), packs_dir=str(base / "backends")),
        )

    def read(self) -> dict:
        try:
            text = Path(self.path).read_text(encoding="utf-8")
        except FileNotFoundError:
            return {}
        import yaml

        data = yaml.safe_load(text)
        if data is None:
            return {}
        if not isinstance(data, dict):
            raise ValueError("settings.yaml must contain a mapping")
        return data

    def load(self) -> CoreSettings:
        return self._db_override(apply(self.defaults, self.read()))

    def _db_override(self, settings: CoreSettings) -> CoreSettings:
        return replace(settings, db_path=os.path.expanduser(self.db)) if self.db else settings

    def write(self, mapping: dict) -> CoreSettings:
        import yaml

        merged = merge(self.read(), mapping)
        _carry_provider_keys(merged, self.load())
        effective = apply(self.defaults, merged, strict=True)
        _strip_clear_flags(merged)
        path = Path(self.path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                dir=path.parent, prefix=f".{path.name}.", suffix=".tmp",
                delete=False, mode="w", encoding="utf-8",
            ) as fh:
                tmp_path = Path(fh.name)
                fh.write(yaml.safe_dump(merged, allow_unicode=True, sort_keys=False))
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
        return self._db_override(effective)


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
        out: list = []
        for item in items:
            if isinstance(item, dict):
                cleared = bool(item.get("clear_api_key"))
                cleaned = {k: v for k, v in item.items()
                           if k != "clear_api_key" and not (cleared and k == "api_key")}
                out.append(cleaned)
            else:
                out.append(item)
        return out

    dreaming = merged.get("dreaming")
    if isinstance(dreaming, dict):
        if "providers" in dreaming and "profiles" in dreaming:
            dreaming.pop("profiles", None)
        for name in ("providers", "profiles"):
            if isinstance(dreaming.get(name), list):
                dreaming[name] = strip(dreaming[name])
    for key in ("dreaming.providers", "dreaming.profiles"):
        if isinstance(merged.get(key), list):
            merged[key] = strip(merged[key])


def append_backend(store, current: CoreSettings, name: str) -> CoreSettings:
    """Append once, preserving order and either existing spelling of the YAML chain."""
    raw = store.read() or {}
    # Read the latest disk chain under the caller's config lock, including hand edits.
    chain = list(apply(current, raw).decision.backends)
    if name not in chain:
        chain.append(name)
        patch = {"decision.backends": chain} if "decision.backends" in raw else {
            "decision": {"backends": chain},
        }
        store.write(patch)
    return replace(current, decision=replace(current.decision, backends=tuple(chain)))
