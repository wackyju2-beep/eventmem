"""Read the archive's local front files and aggregate SQLite metadata only."""

from __future__ import annotations

import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Any

from .front_memory import FrontMemory
from .graph_metadata import enrich_graph_projects, read_front_preferences


def read_archive(db_path: str, front_root: str | Path | None) -> dict[str, Any]:
    """Read project and session summaries without opening a writable Store or EventMem."""
    text, updated_ts = read_front_preferences(front_root)
    archive: dict[str, Any] = {
        "preferences": {"configured": bool(front_root), "text": text, "updated_ts": updated_ts},
        "projects": [],
        "sessions": [],
    }
    if not db_path:
        return archive
    path = Path(db_path).expanduser().absolute()
    if not path.exists():
        return archive

    # .as_uri() quotes path characters (including ?/#) before the SQLite URI options.
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=2.0)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute("BEGIN")  # Same SQLite snapshot for both aggregates.
        projects = [dict(row) for row in conn.execute(
            "SELECT p.id, p.name, p.status, p.created_ts, "
            "       count(e.id) AS events, max(e.ts) AS last "
            "FROM projects p "
            "LEFT JOIN event_projects ep ON ep.project_id = p.id "
            "LEFT JOIN events e ON e.id = ep.event_id "
            "GROUP BY p.id ORDER BY p.name"
        )]
        archive["sessions"] = [dict(row) for row in conn.execute(
            "SELECT session AS id, count(*) AS count, min(ts) AS first, max(ts) AS last "
            "FROM events WHERE session IS NOT NULL AND session != '' "
            "GROUP BY session ORDER BY last DESC, id"
        )]
    archive["projects"] = enrich_graph_projects(projects, front_root)
    if front_root:
        front = FrontMemory(front_root)
        for row in archive["projects"]:
            name = str(row.get("name") or "")
            row["summary"] = ""
            row["context"] = ""
            row["summary_ts"] = None
            row["context_ts"] = None
            try:
                row["summary"] = front.read_summary_raw(name)
                row["context"] = front.read_context_raw(name)
                row["summary_ts"] = front.summary_ts(name)
                row["context_ts"] = front.context_ts(name)
            except ValueError:
                # A name that cannot map to one safe child is not a readable project.
                continue
            except (OSError, RuntimeError):
                continue
    return archive
