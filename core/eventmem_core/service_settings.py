"""File-backed settings for the standalone service and its model CLI."""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path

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
        effective = apply(self.defaults, merged, strict=True)
        path = Path(self.path)
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".yaml.tmp")
        tmp.write_text(yaml.safe_dump(merged, allow_unicode=True, sort_keys=False), encoding="utf-8")
        tmp.replace(path)
        return self._db_override(effective)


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
