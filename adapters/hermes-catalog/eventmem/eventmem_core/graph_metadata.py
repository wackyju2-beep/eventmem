"""Read existing resident front-memory files for graph and archive responses."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Any


def _child(parent: Path, name: str) -> Path | None:
    """Resolve an exact child without following a link or filesystem alias to another name."""
    try:
        candidate = parent / name
        if candidate.is_symlink():
            return None
        resolved = candidate.resolve(strict=True)
        # Compare the actual components; WindowsPath equality folds case.
        if resolved.parent.parts == parent.parts and resolved.name == name:
            return resolved
    except (OSError, RuntimeError, ValueError):
        pass
    return None


def _read(directory: Path, filename: str) -> str:
    path = _child(directory, filename)
    if path is None:
        return ""
    try:
        # Display-only fields: fold newlines and strip.  The byte-exact archive
        # fields (`context`, `summary`, preferences) are read by FrontMemory.
        return path.read_text(encoding="utf-8").strip() if path.is_file() else ""
    except (OSError, UnicodeError):
        return ""


def _resolve_root(front_root: str | Path | None) -> Path | None:
    if front_root:
        try:
            return Path(front_root).expanduser().resolve(strict=True)
        except (OSError, RuntimeError, ValueError):
            pass
    return None


def read_front_preferences(front_root: str | Path | None) -> tuple[str, float | None]:
    """Return the real global file and its mtime, without creating a missing file."""
    root = _resolve_root(front_root)
    path = _child(root, "user-preferences.md") if root is not None else None
    if path is not None:
        try:
            if path.is_file():
                with path.open("r", encoding="utf-8", newline="") as handle:
                    return handle.read(), os.fstat(handle.fileno()).st_mtime
        except (OSError, UnicodeError):
            pass
    return "", None


def enrich_graph_projects(projects: list[dict[str, Any]],
                          front_root: str | Path | None) -> list[dict[str, Any]]:
    """Return DB project rows with optional `description` and `intro` from local files.

    The DB is authoritative for the project list. A missing root, invalid name, or
    absent/unreadable field leaves the original row usable. Never creates files and
    never uses the user's global preferences or the model's rendered prompt blocks.
    """
    if not projects:
        return projects
    root = _resolve_root(front_root)
    if root is None:
        return projects
    projects_root = _child(root, "projects")
    if projects_root is None:
        return projects

    enriched = []
    for row in projects:
        name = str(row.get("name") or "")
        if (not name or name != name.strip() or name in {".", ".."} or Path(name).is_absolute()
                or any(char in name for char in ("/", "\\", "\0"))
                or (os.name == "nt" and (":" in name or name.endswith(".") or Path(name).is_reserved()))):
            enriched.append(row)
            continue
        directory = _child(projects_root, name)
        if directory is None:
            enriched.append(row)
            continue
        summary = _read(directory, "summary.md")
        description = next((line.strip() for line in summary.splitlines() if line.strip()), "")
        intro = _read(directory, "context.md")
        metadata = {}
        if description:
            metadata["description"] = description
        if intro:
            metadata["intro"] = intro
        enriched.append({**row, **metadata} if metadata else row)
    return enriched
