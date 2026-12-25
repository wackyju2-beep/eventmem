"""Human-editable resident memory owned by eventmem.

The event log stores history.  This module stores the small amount of context that
must be present before a query-dependent recall: global user preferences and the
active project's summary/context files.

Writes are intentionally boring: validate the name, compare the caller's expected
text with what is actually on disk, then replace one file atomically while holding a
per-root lock.  A conflict never touches the file, and a failed write leaves the old
content intact.
"""

from __future__ import annotations

import os
import stat
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Optional

from .i18n import tr
from .settings import RecallPolicy

__all__ = ["FrontConflict", "FrontMemory", "FrontPartialWrite", "FrontStorageError", "PreferencesOverBudget"]


#: One lock per front-memory root, shared by every FrontMemory instance in the
#: process.  The daemon creates a fresh instance per request; the lock must not be.
_LOCKS: dict[str, threading.RLock] = {}
_LOCKS_GUARD = threading.Lock()


def _root_lock(root: Path) -> threading.RLock:
    key = os.path.normcase(os.path.abspath(str(root)))
    with _LOCKS_GUARD:
        lock = _LOCKS.get(key)
        if lock is None:
            lock = _LOCKS[key] = threading.RLock()
        return lock


class FrontConflict(RuntimeError):
    """The file changed since the caller read it; ``current`` is the disk content."""

    def __init__(self, current: dict[str, Any]):
        super().__init__("front memory changed on disk")
        self.current = current


class FrontStorageError(RuntimeError):
    """The front-memory file exists but cannot be read or stat'ed safely.

    Writers must fail closed: treating an unreadable file as empty would overwrite
    content the daemon could not see.
    """


class FrontPartialWrite(RuntimeError):
    """A multi-file write failed after committing files and rollback also failed.

    ``saved`` names the files whose new raw content is still on disk, ``failed`` is
    the file whose write raised, and ``current`` is the exact on-disk snapshot.
    """

    def __init__(self, saved: list[str], failed: str, current: dict[str, Any],
                 error: str = ""):
        super().__init__("front memory partially written")
        self.saved = list(saved)
        self.failed = failed
        self.current = current
        self.error = error


class PreferencesOverBudget(ValueError):
    def __init__(self, chars: int, limit_chars: int):
        self.chars = chars
        self.limit_chars = limit_chars
        super().__init__(tr(
            f"常驻用户偏好共 {chars} 字符，超过上限 {limit_chars}。请压缩或删改全文后重试；原文件未修改。",
            f"Standing preferences have {chars} characters, exceeding the limit of {limit_chars}. "
            "Condense or edit the full text and retry; the original is unchanged.",
        ))

    def payload(self) -> dict[str, Any]:
        return {"error": str(self), "chars": self.chars, "limit_chars": self.limit_chars}


class FrontMemory:
    """Read and atomically update eventmem's resident Markdown layers."""

    USER_FILENAME = "user-preferences.md"
    SUMMARY_FILENAME = "summary.md"
    CONTEXT_FILENAME = "context.md"
    MAX_SUMMARY_CHARS = 240
    #: Hard safety caps for the files themselves (the prompt layers clip much earlier).
    MAX_USER_FILE_CHARS = 200_000
    MAX_CONTEXT_FILE_CHARS = 400_000

    def __init__(self, root: str | Path | None, policy: RecallPolicy | None = None):
        self.root = Path(root).expanduser() if root else None
        self.policy = policy or RecallPolicy()

    @property
    def enabled(self) -> bool:
        return self.root is not None

    @property
    def projects_root(self) -> Optional[Path]:
        """Mint-compatible read-only view of the per-project directory."""
        return self.root / "projects" if self.root is not None else None

    @contextmanager
    def root_lock(self):
        """Serialize Dreaming's reconcile-read-write cycle with front-memory writes."""
        root = self._root(create=True)
        with _root_lock(root):
            yield root

    # ------------------------------------------------------------------ paths

    def _require_root(self) -> Path:
        if self.root is None:
            raise RuntimeError("front memory root is not configured")
        return self.root

    def _root(self, *, create: bool = False) -> Path:
        raw = self._require_root()
        if create:
            try:
                raw.mkdir(parents=True, exist_ok=True)
            except OSError as exc:
                raise OSError(f"cannot create front memory root: {exc}") from exc
        try:
            resolved = raw.resolve(strict=True)
        except (OSError, RuntimeError, ValueError) as exc:
            raise OSError(f"front memory root is unavailable: {exc}") from exc
        if not resolved.is_dir():
            raise ValueError("front memory root is not a directory")
        return resolved

    @staticmethod
    def _valid_project_name(name: str) -> bool:
        if not name or name != name.strip() or name in {".", ".."}:
            return False
        if Path(name).is_absolute():
            return False
        if any(char in name for char in ("/", "\\", "\0")):
            return False
        if os.name == "nt":
            if ":" in name or name.endswith("."):
                return False
            reserved = getattr(Path(name), "is_reserved", None)
            if callable(reserved):
                try:
                    if reserved():
                        return False
                except (OSError, ValueError):
                    return False
        return True

    @staticmethod
    def _is_link(path: Path) -> bool:
        try:
            if path.is_symlink():
                return True
            junction = getattr(path, "is_junction", None)
            return bool(junction()) if callable(junction) else False
        except OSError:
            return True

    def _project_dir(self, name: str, *, create: bool = False) -> Path:
        raw_name = str(name or "")
        if raw_name != raw_name.strip():
            raise ValueError("invalid project name for front memory")
        name = raw_name
        if not self._valid_project_name(name):
            raise ValueError("invalid project name for front memory")
        root = self._root(create=create)
        projects = root / "projects"
        if create:
            projects.mkdir(parents=True, exist_ok=True)
        if self._is_link(projects):
            raise ValueError("front memory projects directory is a symlink")
        candidate = projects / name
        if self._is_link(candidate):
            raise ValueError("project directory is a symlink")
        resolved = candidate.resolve(strict=False)
        if resolved != root and root not in resolved.parents:
            raise ValueError("project path escapes front memory root")
        if resolved.name != name:
            # Windows folds case; a differently-cased directory is another name.
            raise ValueError("project path aliases another name")
        if create:
            if candidate.exists() and not candidate.is_dir():
                raise ValueError("project path is not a directory")
            candidate.mkdir(parents=True, exist_ok=True)
            if self._is_link(candidate):
                raise ValueError("project directory is a symlink")
        return candidate

    @staticmethod
    def _file(directory: Path, filename: str) -> Optional[Path]:
        path = directory / filename
        return None if FrontMemory._is_link(path) else path

    @staticmethod
    def _clean(text: object) -> str:
        return str(text or "").replace("\r\n", "\n").replace("\r", "\n").strip()

    @staticmethod
    def _clip(text: str, limit: int) -> str:
        if len(text) <= limit:
            return text
        marker = tr("…（eventmem 已截断）", "… (eventmem truncated)")
        if limit <= len(marker):
            return text[:limit]
        clipped = text[: limit - len(marker) - 1].rstrip()
        return f"{clipped}\n{marker}" if clipped else marker

    def _validate_user(self, text: str) -> None:
        chars = len(self._clean(text))
        if chars > self.policy.user_preferences_chars:
            raise PreferencesOverBudget(chars, self.policy.user_preferences_chars)
        if len(text) > self.MAX_USER_FILE_CHARS:
            raise ValueError("user preferences file is too long")

    @classmethod
    def _validate_summary(cls, summary: object, *, allow_empty: bool = False) -> None:
        if not isinstance(summary, str):
            raise ValueError("project summary must be a string")
        lines = [line.strip() for line in summary.splitlines() if line.strip()]
        if allow_empty and not lines:
            return
        if len(lines) != 1:
            raise ValueError("project summary must contain exactly one non-empty line")
        if len(lines[0]) > cls.MAX_SUMMARY_CHARS:
            raise ValueError("project summary is too long")

    # ------------------------------------------------------------------- read

    def _read_raw(self, path: Optional[Path]) -> str:
        """Exact file text, including CRLF and leading/trailing whitespace."""
        if path is None or FrontMemory._is_link(path):
            return ""
        try:
            if not path.is_file():
                return ""
            # newline="" disables universal-newline translation; the envelope
            # round trip must not silently turn CRLF into LF.
            with path.open("r", encoding="utf-8", newline="") as handle:
                return handle.read()
        except (OSError, UnicodeError):
            return ""

    def _read_raw_strict(self, path: Optional[Path]) -> str:
        """Exact text for a write, failing closed on unreadable content.

        Only a genuinely absent file is empty.  A permission error, an invalid UTF-8
        byte sequence, a directory, or any other stat/open failure must not become
        ``""``: a subsequent replace would silently destroy content.
        """
        if path is None:
            return ""
        if FrontMemory._is_link(path):
            raise FrontStorageError("front memory file is a symlink")
        try:
            info = path.stat()
        except FileNotFoundError:
            return ""
        except OSError as exc:
            raise FrontStorageError("cannot stat front memory file") from exc
        if not stat.S_ISREG(info.st_mode):
            raise FrontStorageError("front memory path is not a regular file")
        try:
            with path.open("r", encoding="utf-8", newline="") as handle:
                return handle.read()
        except (OSError, UnicodeError) as exc:
            raise FrontStorageError("cannot read front memory file") from exc

    def _read(self, path: Optional[Path]) -> str:
        """Canonical text for prompt injection and display, never for writes."""
        return self._clean(self._read_raw(path))

    @staticmethod
    def _mtime(path: Optional[Path]) -> Optional[float]:
        if path is None or FrontMemory._is_link(path):
            return None
        try:
            return float(path.stat(follow_symlinks=False).st_mtime)
        except (OSError, ValueError):
            return None

    def read_user_raw(self) -> str:
        if self.root is None:
            return ""
        try:
            return self._read_raw(self._file(self._root(), self.USER_FILENAME))
        except (OSError, ValueError):
            return ""

    def read_user(self) -> str:
        """Canonical text for prompt injection (newlines folded, edges stripped)."""
        return self._clean(self.read_user_raw())

    def _user_details(self, text: str, path: Optional[Path] = None) -> dict[str, Any]:
        return {"text": text, "updated_ts": self._mtime(path), "chars": len(self._clean(text)),
                "limit_chars": self.policy.user_preferences_chars}

    def user_snapshot(self) -> dict[str, Any]:
        try:
            self._require_root().lstat()
        except FileNotFoundError:
            return self._user_details("")
        root = self._root()
        with _root_lock(root):
            path = self._user_path()
            text = self._read_raw_strict(path)
            return self._user_details(text, path)

    def read_summary_raw(self, name: str) -> str:
        if self.root is None:
            return ""
        directory = self._project_dir(name)
        return self._read_raw(self._file(directory, self.SUMMARY_FILENAME))

    def read_summary(self, name: str) -> str:
        """Canonical one-line description used by prompts and recall."""
        text = self.read_summary_raw(name)
        return next((line.strip() for line in text.splitlines() if line.strip()), "")

    def read_context_raw(self, name: str) -> str:
        if self.root is None:
            return ""
        directory = self._project_dir(name)
        return self._read_raw(self._file(directory, self.CONTEXT_FILENAME))

    def read_context(self, name: str) -> str:
        """Canonical text for prompt injection."""
        return self._clean(self.read_context_raw(name))

    def summary_ts(self, name: str) -> Optional[float]:
        if self.root is None:
            return None
        try:
            directory = self._project_dir(name)
        except (OSError, ValueError):
            return None
        return self._mtime(self._file(directory, self.SUMMARY_FILENAME))

    def context_ts(self, name: str) -> Optional[float]:
        if self.root is None:
            return None
        try:
            directory = self._project_dir(name)
        except (OSError, ValueError):
            return None
        return self._mtime(self._file(directory, self.CONTEXT_FILENAME))

    def snapshot(self, name: str) -> dict[str, Any]:
        return {
            "project": str(name),
            "summary": self.read_summary_raw(name),
            "context": self.read_context_raw(name),
            "summary_ts": self.summary_ts(name),
            "context_ts": self.context_ts(name),
        }

    def project_snapshot(self, name: str) -> dict[str, Any]:
        """Exact project files for CAS; unreadable or linked files fail closed."""
        try:
            self._require_root().lstat()
        except FileNotFoundError:
            if not self._valid_project_name(name):
                raise ValueError("invalid project name for front memory")
            return {"project": name, "summary": "", "context": "",
                    "summary_ts": None, "context_ts": None}
        root = self._root()
        with _root_lock(root):
            directory = self._project_dir(name)
            summary = self._file(directory, self.SUMMARY_FILENAME)
            context = self._file(directory, self.CONTEXT_FILENAME)
            if summary is None or context is None:
                raise FrontStorageError("project front memory is a symlink")
            return {"project": name, "summary": self._read_raw_strict(summary),
                    "context": self._read_raw_strict(context),
                    "summary_ts": self._mtime(summary), "context_ts": self._mtime(context)}

    # ------------------------------------------------------------------ write

    @staticmethod
    def _replace(temp: Path, path: Path) -> None:
        # Windows readers (or the editor's next poll) can briefly hold the target.
        for attempt in range(4):
            try:
                os.replace(temp, path)
                return
            except PermissionError:
                if attempt == 3:
                    raise
                time.sleep(0.05 * (attempt + 1))

    def _write(self, path: Path, text: str, *, mode: Optional[int] = None) -> Path:
        path.parent.mkdir(parents=True, exist_ok=True)
        if FrontMemory._is_link(path):
            raise ValueError("refusing to write through a symlink")
        if mode is None:
            try:
                mode = stat.S_IMODE(path.stat(follow_symlinks=False).st_mode)
            except FileNotFoundError:
                mode = 0o600  # mkstemp's private default for a brand-new file
            except OSError:
                mode = None
        fd, temp_name = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".",
                                        suffix=".tmp")
        temp = Path(temp_name)
        try:
            with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(text)
                handle.flush()
                os.fsync(handle.fileno())
                # mkstemp creates 0600; a replace must not silently tighten or
                # otherwise change the mode of an existing shared file.
                if mode is not None:
                    try:
                        if hasattr(os, "fchmod"):
                            os.fchmod(handle.fileno(), mode)
                        else:
                            os.chmod(temp_name, mode)
                    except OSError:
                        pass
            self._replace(temp, path)
            return path
        finally:
            try:
                if temp.exists():
                    temp.unlink()
            except OSError:
                pass

    def _user_path(self, *, create: bool = False) -> Path:
        root = self._root(create=create)
        path = self._file(root, self.USER_FILENAME)
        if path is None:
            raise ValueError("user preferences file is a symlink")
        return path

    @contextmanager
    def _user_write_lock(self, root: Path):
        """Serialize preference writes across Hermes providers and the daemon.

        Lock a stable inode rather than the Markdown file, which is atomically replaced.
        The lock file is intentionally not unlinked when the last writer exits.
        """
        path = self._file(root, ".user-preferences.lock")
        if path is None:
            raise FrontStorageError("user preferences lock is a symlink")
        flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
        fd = os.open(path, flags, 0o600)
        try:
            if os.name == "nt":
                import msvcrt

                deadline = time.monotonic() + 15.0
                while True:
                    try:
                        msvcrt.locking(fd, msvcrt.LK_NBLCK, 1)
                        break
                    except OSError:
                        if time.monotonic() >= deadline:
                            raise
                        time.sleep(0.05)
            else:
                import fcntl

                fcntl.flock(fd, fcntl.LOCK_EX)
            yield
        finally:
            os.close(fd)  # closing releases either kind of lock, including on write failure

    def ensure_project(self, name: str) -> None:
        if self.root is None:
            return
        root = self._root(create=True)
        with _root_lock(root):
            directory = self._project_dir(name, create=True)
            for filename in (self.SUMMARY_FILENAME, self.CONTEXT_FILENAME):
                path = directory / filename
                if not path.exists():
                    self._write(path, "")

    def write_user(self, content: str) -> Path:
        """Legacy full replacement: normalized text plus one trailing newline."""
        if not isinstance(content, str):
            raise ValueError("content must be a string")
        self._validate_user(content)
        text = self._clean(content)
        root = self._root(create=True)
        with _root_lock(root), self._user_write_lock(root):
            path = self._user_path()
            self._read_raw_strict(path)
            self._write(path, text + "\n")
            return path

    def write_summary(self, name: str, content: str) -> Path:
        """Legacy full replacement: the single summary line plus one newline."""
        self._validate_summary(content)
        summary = next(line.strip() for line in self._clean(content).splitlines()
                       if line.strip())
        root = self._root(create=True)
        with _root_lock(root):
            self.ensure_project(name)
            directory = self._project_dir(name)
            path = self._file(directory, self.SUMMARY_FILENAME)
            if path is None:
                raise ValueError("project summary is a symlink")
            self._read_raw_strict(path)
            self._write(path, summary + "\n")
            return path

    def write_context(self, name: str, content: str) -> Path:
        """Legacy full replacement: normalized text plus one trailing newline."""
        if not isinstance(content, str):
            raise ValueError("content must be a string")
        if len(content) > self.MAX_CONTEXT_FILE_CHARS:
            raise ValueError("project context is too long")
        text = self._clean(content)
        root = self._root(create=True)
        with _root_lock(root):
            self.ensure_project(name)
            directory = self._project_dir(name)
            path = self._file(directory, self.CONTEXT_FILENAME)
            if path is None:
                raise ValueError("project context is a symlink")
            self._read_raw_strict(path)
            self._write(path, text + "\n")
            return path

    def _restore(self, path: Path, old_raw: str, old_stat: os.stat_result | None) -> None:
        """Best-effort exact rollback of one file and its mtime."""
        if old_stat is None:
            try:
                path.unlink()
            except FileNotFoundError:
                pass
            return
        self._write(path, old_raw, mode=stat.S_IMODE(old_stat.st_mode))
        try:
            os.utime(path, ns=(old_stat.st_atime_ns, old_stat.st_mtime_ns))
        except OSError:
            pass

    # ------------------------------------------------------- checked updates

    def replace_user(self, text: str, expected: str) -> dict[str, Any]:
        """Replace the global file iff ``expected`` exactly matches the raw disk text."""
        if not isinstance(text, str) or not isinstance(expected, str):
            raise ValueError("text and expected must be strings")
        root = self._root(create=True)
        with _root_lock(root), self._user_write_lock(root):
            path = self._user_path()
            current = self._read_raw_strict(path)
            if expected != current:
                raise FrontConflict(self._user_details(current, path))
            if text != current:
                self._validate_user(text)
                self._write(path, text)
            return self._user_details(text, path)

    def replace_project(self, name: str, *, summary: Optional[str] = None,
                        context: Optional[str] = None,
                        expected_summary: Optional[str] = None,
                        expected_context: Optional[str] = None,
                        allow_empty_summary: bool = False) -> dict[str, Any]:
        """Replace one or both project files iff each expected value still matches.

        The comparison and the write are byte-exact.  When both files change, the
        first replaced file is rolled back if the second write fails.  If that
        rollback also fails, ``FrontPartialWrite`` reports exactly which new files
        remain; no partial state is ever reported as a clean failure.
        """
        if summary is None and context is None:
            raise ValueError("summary or context is required")
        if summary is not None:
            if not isinstance(expected_summary, str):
                raise ValueError("summary and expected_summary must be strings")
            self._validate_summary(summary, allow_empty=allow_empty_summary)
        if context is not None:
            if not isinstance(context, str) or not isinstance(expected_context, str):
                raise ValueError("context and expected_context must be strings")
            if len(context) > self.MAX_CONTEXT_FILE_CHARS:
                raise ValueError("project context is too long")

        root = self._root(create=True)
        with _root_lock(root):
            directory = self._project_dir(name, create=True)
            summary_path = self._file(directory, self.SUMMARY_FILENAME)
            context_path = self._file(directory, self.CONTEXT_FILENAME)
            if summary_path is None or context_path is None:
                raise ValueError("project front memory is a symlink")
            current_summary = self._read_raw_strict(summary_path)
            current_context = self._read_raw_strict(context_path)

            if summary is not None and expected_summary != current_summary:
                raise FrontConflict(self.snapshot(name))
            if context is not None and expected_context != current_context:
                raise FrontConflict(self.snapshot(name))

            writes: list[tuple[Path, str, str]] = []
            if summary is not None and summary != current_summary:
                writes.append((summary_path, current_summary, summary))
            if context is not None and context != current_context:
                writes.append((context_path, current_context, context))
            if not writes:
                return self.snapshot(name)

            old_stats: dict[Path, os.stat_result | None] = {}
            for path, _old, _new in writes:
                try:
                    old_stats[path] = path.stat(follow_symlinks=False)
                except FileNotFoundError:
                    old_stats[path] = None
                except OSError as exc:
                    raise FrontStorageError("cannot stat front memory file") from exc

            written: list[tuple[Path, str, os.stat_result | None]] = []
            for path, old_raw, new_raw in writes:
                try:
                    self._write(path, new_raw)
                except Exception as exc:
                    rollback_failed = []
                    for done_path, done_old, done_stat in reversed(written):
                        try:
                            self._restore(done_path, done_old, done_stat)
                        except Exception:
                            rollback_failed.append(done_path.name)
                    if rollback_failed:
                        raise FrontPartialWrite(
                            rollback_failed, path.name, self.snapshot(name),
                            f"{type(exc).__name__}: {exc}",
                        ) from exc
                    raise
                written.append((path, old_raw, old_stats[path]))
            return self.snapshot(name)

    # --------------------------------------------------------------- rendered

    def system_prompt_block(self) -> str:
        """The stable, query-independent global layer."""
        user = self._clip(self.read_user(), self.policy.user_preferences_chars)
        if not user:
            return ""
        return tr("[eventmem] 用户常驻偏好\n", "[eventmem] resident user preferences\n") + user

    def project_context(self, name: str, *, suggested: bool = False) -> str:
        """The dynamic layer for the session's current project."""
        name = str(name or "").strip()
        if not name or self.root is None:
            return ""
        try:
            summary = self.read_summary(name)
            context = self._clip(self.read_context(name), self.policy.project_context_chars)
        except (OSError, ValueError):
            return ""
        if not summary and not context:
            return ""
        heading = (tr("[eventmem] 本轮候选项目：%s（仅供参考，尚未绑定会话）",
                      "[eventmem] suggested project for this turn: %s (not a session binding)")
                   if suggested else tr("[eventmem] 当前项目：%s", "[eventmem] active project: %s"))
        out = [heading % name]
        if summary:
            out.append(tr("项目简介：%s", "project summary: %s") % summary)
        if context:
            out.append(tr("项目基本信息：\n%s", "project context:\n%s") % context)
        return "\n".join(out)

    def update(self, target: str, *, project: str = "", content: str = "",
               expected: Optional[str] = None) -> Path:
        target = str(target or "").strip()
        if target == "user-preferences":
            if expected is not None:
                self.replace_user(content, expected)
                return self._user_path()
            return self.write_user(content)
        if target == "project-summary":
            if expected is not None:
                self.replace_project(project, summary=content, expected_summary=expected)
                return self._project_dir(project) / self.SUMMARY_FILENAME
            return self.write_summary(project, content)
        if target == "project-context":
            if expected is not None:
                self.replace_project(project, context=content, expected_context=expected)
                return self._project_dir(project) / self.CONTEXT_FILENAME
            return self.write_context(project, content)
        raise ValueError("unknown front memory target")
