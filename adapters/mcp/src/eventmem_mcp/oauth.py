"""Single-user OAuth 2.0 authorization server for the eventmem MCP adapter.

The adapter is a private, single-user resource server.  It deliberately does not
run a full identity provider:

* one pre-provisioned client (``client_id`` / ``client_secret``),
* one owner password (scrypt hash, never stored in plaintext),
* authorization code + PKCE (S256),
* short-lived signed access tokens and rotating refresh tokens.

Discovery endpoints are publicly reachable (they contain no secrets), as are
``/oauth/authorize`` and ``/oauth/token`` (they authenticate the client/owner
themselves).  Everything else goes through :class:`AuthMiddleware`.  Dynamic
client registration is intentionally absent: a public single-user server must
not accept arbitrary new clients.

All state stays outside the eventmem core and outside the repository.  The
refresh-token store contains SHA-256 hashes only, so deleting the state file
revokes every session.
"""

from __future__ import annotations

import asyncio
import base64
from contextlib import contextmanager
import hashlib
import hmac
import html
import json
import logging
import os
import re
import secrets
import stat
import tempfile
import threading
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable, Mapping
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from starlette.requests import Request
from starlette.responses import HTMLResponse, JSONResponse, RedirectResponse, Response

from .config import ConfigError, Settings, _normalize_public_url

logger = logging.getLogger("eventmem_mcp.oauth")

READ_SCOPE = "eventmem:read"
WRITE_SCOPE = "eventmem:write"
_CSRF_COOKIE = "eventmem_oauth_csrf"
_ACCESS_PREFIX = "v1."
_REFRESH_PREFIX = "rt_"
_CSRF_TTL = 600
_CODE_TTL = 60
_ACCESS_TTL = 3600
_REFRESH_TTL = 30 * 24 * 3600
_LOGIN_MAX_FAILURES = 5
_LOGIN_WINDOW = 15 * 60
_LOGIN_LOCKOUT = 15 * 60
_PKCE_RE = re.compile(r"^[A-Za-z0-9_-]{43,128}$")


class OAuthError(RuntimeError):
    """A safe, user-facing OAuth failure (never includes token material)."""


# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def _b64d(value: str) -> bytes:
    padded = value + "=" * (-len(value) % 4)
    return base64.urlsafe_b64decode(padded.encode("ascii"))


def _check_file_permissions(path: Path, label: str) -> None:
    """Warn (not fail) when a secret-bearing file is group/world readable."""

    if os.name == "nt":
        return
    try:
        mode = stat.S_IMODE(os.stat(path).st_mode)
    except OSError:
        return
    if mode & 0o077:
        logger.warning(
            "%s %s has permissions 0%o; restrict it with: chmod 600 %s",
            label,
            path,
            mode,
            path,
        )


@dataclass(frozen=True)
class PasswordHash:
    """A salted scrypt password hash using only the standard library."""

    salt: bytes
    digest: bytes
    n: int = 2**14
    r: int = 8
    p: int = 1

    @classmethod
    def create(cls, password: str) -> "PasswordHash":
        if not isinstance(password, str) or len(password) < 8:
            raise ConfigError("OAuth owner password must be at least 8 characters")
        salt = secrets.token_bytes(16)
        n, r, p = 2**14, 8, 1
        digest = hashlib.scrypt(
            password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=32
        )
        return cls(salt=salt, digest=digest, n=n, r=r, p=p)

    def verify(self, password: str) -> bool:
        if not isinstance(password, str):
            return False
        try:
            candidate = hashlib.scrypt(
                password.encode("utf-8"),
                salt=self.salt,
                n=self.n,
                r=self.r,
                p=self.p,
                dklen=len(self.digest),
            )
        except (ValueError, OSError):
            return False
        return hmac.compare_digest(candidate, self.digest)

    def to_json(self) -> dict[str, Any]:
        return {
            "algorithm": "scrypt",
            "n": self.n,
            "r": self.r,
            "p": self.p,
            "salt": _b64e(self.salt),
            "hash": _b64e(self.digest),
        }

    @classmethod
    def from_json(cls, value: Mapping[str, Any]) -> "PasswordHash":
        if value.get("algorithm") != "scrypt":
            raise ConfigError("OAuth config password.algorithm must be 'scrypt'")
        try:
            n = int(value["n"])
            r = int(value["r"])
            p = int(value["p"])
            salt = _b64d(str(value["salt"]))
            digest = _b64d(str(value["hash"]))
        except (KeyError, TypeError, ValueError) as exc:
            raise ConfigError("OAuth config has an invalid password hash") from exc
        if n < 2**12 or n > 2**20 or r < 1 or p < 1 or len(salt) < 8 or len(digest) < 16:
            raise ConfigError("OAuth config has an unsafe password hash")
        return cls(salt=salt, digest=digest, n=n, r=r, p=p)


def _normalize_redirect_uri(value: str) -> str:
    raw = (value or "").strip()
    if not raw:
        raise ConfigError("OAuth redirect URI must not be empty")
    parsed = urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        raise ConfigError(f"invalid OAuth redirect URI: {raw!r}")
    if "*" in parsed.netloc:
        raise ConfigError("OAuth redirect URI must not contain a wildcard")
    if parsed.fragment:
        raise ConfigError(f"OAuth redirect URI must not contain a fragment: {raw!r}")
    if parsed.username is not None or parsed.password is not None:
        raise ConfigError("OAuth redirect URI must not contain credentials")
    if parsed.scheme == "http":
        hostname = (parsed.hostname or "").lower()
        if hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise ConfigError("OAuth redirect URI must use https:// unless it is loopback")
    return raw


@dataclass(frozen=True)
class OAuthConfig:
    """Pre-provisioned single-client OAuth material."""

    client_id: str
    client_secret: str
    signing_key: str
    public_url: str
    password: PasswordHash
    allowed_redirect_uris: tuple[str, ...]
    access_ttl: int = _ACCESS_TTL
    refresh_ttl: int = _REFRESH_TTL

    def __post_init__(self) -> None:
        if not self.client_id or len(self.client_id) > 128:
            raise ConfigError("OAuth client_id must be 1-128 characters")
        if not self.client_secret or len(self.client_secret) < 16:
            raise ConfigError("OAuth client_secret must be at least 16 characters")
        if not self.signing_key or len(self.signing_key.encode("utf-8")) < 32:
            raise ConfigError("OAuth signing_key must be at least 32 bytes")
        public_url = _normalize_public_url(self.public_url)
        if not public_url:
            raise ConfigError("OAuth config requires public_url")
        object.__setattr__(self, "public_url", public_url)
        redirects = tuple(_normalize_redirect_uri(uri) for uri in self.allowed_redirect_uris)
        if not redirects:
            raise ConfigError("OAuth config requires at least one allowed redirect URI")
        object.__setattr__(self, "allowed_redirect_uris", redirects)
        if not 60 <= int(self.access_ttl) <= 24 * 3600:
            raise ConfigError("OAuth access_ttl must be between 60 and 86400 seconds")
        if not 3600 <= int(self.refresh_ttl) <= 365 * 24 * 3600:
            raise ConfigError("OAuth refresh_ttl must be between 1 hour and 365 days")
        object.__setattr__(self, "access_ttl", int(self.access_ttl))
        object.__setattr__(self, "refresh_ttl", int(self.refresh_ttl))


def load_oauth_config(path: str | os.PathLike[str]) -> OAuthConfig:
    """Load and validate the local OAuth config file."""

    config_path = Path(path).expanduser()
    try:
        raw = config_path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ConfigError(
            f"cannot read OAuth config {config_path}; run `eventmem-mcp oauth-init` first "
            f"({exc.__class__.__name__})"
        ) from exc
    _check_file_permissions(config_path, "OAuth config")
    try:
        data = json.loads(raw)
    except ValueError as exc:
        raise ConfigError(f"OAuth config {config_path} is not valid JSON") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"OAuth config {config_path} must be a JSON object")
    try:
        password = PasswordHash.from_json(data["password"])
        redirects = data["allowed_redirect_uris"]
        if not isinstance(redirects, list) or not all(
            isinstance(item, str) for item in redirects
        ):
            raise ConfigError("OAuth config allowed_redirect_uris must be a list of strings")
        return OAuthConfig(
            client_id=str(data["client_id"]),
            client_secret=str(data["client_secret"]),
            signing_key=str(data["signing_key"]),
            public_url=str(data.get("public_url") or ""),
            password=password,
            allowed_redirect_uris=tuple(redirects),
            access_ttl=int(_ACCESS_TTL if data.get("access_ttl") is None else data["access_ttl"]),
            refresh_ttl=int(_REFRESH_TTL if data.get("refresh_ttl") is None else data["refresh_ttl"]),
        )
    except (KeyError, TypeError, ValueError) as exc:
        if isinstance(exc, ConfigError):
            raise
        raise ConfigError(f"OAuth config {config_path} is missing or has invalid fields") from exc


def create_oauth_config(
    *,
    public_url: str,
    redirect_uris: list[str] | tuple[str, ...],
    password: str,
) -> OAuthConfig:
    """Generate fresh client/signing material (used by ``oauth-init`` and tests)."""

    if len(password) < 8:
        raise ConfigError("OAuth owner password must be at least 8 characters")
    return OAuthConfig(
        client_id="em_" + secrets.token_urlsafe(24),
        client_secret="ems_" + secrets.token_urlsafe(32),
        signing_key=secrets.token_urlsafe(48),
        public_url=public_url,
        password=PasswordHash.create(password),
        allowed_redirect_uris=tuple(redirect_uris),
    )


def config_to_json(config: OAuthConfig) -> dict[str, Any]:
    return {
        "client_id": config.client_id,
        "client_secret": config.client_secret,
        "signing_key": config.signing_key,
        "public_url": config.public_url,
        "password": config.password.to_json(),
        "allowed_redirect_uris": list(config.allowed_redirect_uris),
        "access_ttl": config.access_ttl,
        "refresh_ttl": config.refresh_ttl,
    }


def write_oauth_config(path: str | os.PathLike[str], config: OAuthConfig) -> Path:
    """Write the config atomically with mode 0600."""

    target = Path(path).expanduser()
    # Only a newly created directory gets 0700.  Never chmod an existing
    # directory such as /tmp that the caller happened to choose.
    target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    data = json.dumps(config_to_json(config), ensure_ascii=False, indent=2) + "\n"
    _atomic_write(target, data.encode("utf-8"))
    return target


# ---------------------------------------------------------------------------
# Refresh-token state
# ---------------------------------------------------------------------------


def _atomic_write(path: Path, payload: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".eventmem-oauth-", dir=str(path.parent))
    tmp = Path(tmp_name)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(payload)
            handle.flush()
            os.fsync(handle.fileno())
        try:
            os.chmod(tmp, 0o600)
        except OSError:
            pass
        os.replace(tmp, path)
        try:
            os.chmod(path, 0o600)
        except OSError:
            pass
    finally:
        try:
            tmp.unlink()
        except FileNotFoundError:
            pass


class _InvalidScopeError(Exception):
    """Raised when a refresh_token request asks for scopes beyond its grant."""


class OAuthStateStore:
    """Durable hashed refresh-token store (one process, atomic replace)."""

    def __init__(self, path: str | os.PathLike[str]) -> None:
        self.path = Path(path).expanduser()
        self._lock = threading.Lock()

    def _read(self) -> dict[str, Any]:
        if not self.path.exists():
            return {"version": 1, "refresh_tokens": {}}
        _check_file_permissions(self.path, "OAuth state")
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, ValueError) as exc:
            raise OAuthError("OAuth state file is unreadable or corrupt; delete it to revoke sessions") from exc
        if (
            not isinstance(data, dict)
            or data.get("version") != 1
            or not isinstance(data.get("refresh_tokens"), dict)
        ):
            raise OAuthError("OAuth state file has an unsupported format; delete it to revoke sessions")
        return data

    @contextmanager
    def _file_lock(self):
        fd: int | None = None
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            lock_path = self.path.with_name(self.path.name + ".lock")
            flags = os.O_CREAT | os.O_RDWR | getattr(os, "O_NOFOLLOW", 0)
            fd = os.open(lock_path, flags, 0o600)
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
        except OSError as exc:
            if fd is not None:
                os.close(fd)
            raise OAuthError("OAuth state file is not writable") from exc
        try:
            yield
        finally:
            os.close(fd)

    def _write(self, data: dict[str, Any]) -> None:
        _atomic_write(self.path, json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8"))

    def add_refresh(self, token_hash: str, record: dict[str, Any], *, now: float) -> None:
        with self._lock, self._file_lock():
            data = self._read()
            tokens = data["refresh_tokens"]
            tokens[token_hash] = record
            # Opportunistic pruning keeps the file bounded without a timer.
            tokens = {
                key: value
                for key, value in tokens.items()
                if isinstance(value, dict) and float(value.get("expires_at") or 0) > now
            }
            data["refresh_tokens"] = tokens
            self._write(data)

    def consume_refresh(self, token_hash: str) -> dict[str, Any] | None:
        with self._lock, self._file_lock():
            data = self._read()
            record = data["refresh_tokens"].pop(token_hash, None)
            if record is not None:
                self._write(data)
            return record

    def rotate_refresh(
        self,
        old_hash: str,
        new_hash: str,
        *,
        client_id: str,
        now: float,
        default_scope: str,
        allowed_scopes: tuple[str, ...],
        expires_at: float,
        requested_scope: str = "",
    ) -> dict[str, Any] | None:
        """Atomically validate and replace one refresh token in a single write."""
        with self._lock, self._file_lock():
            data = self._read()
            tokens = data["refresh_tokens"]
            record = tokens.get(old_hash)
            if not isinstance(record, dict):
                return None
            if float(record.get("expires_at") or 0) <= now:
                return None
            if not _safe_eq(str(record.get("client_id") or ""), client_id):
                return None
            scope = str(record.get("scope") or default_scope)
            granted = set(scope.split())
            if not granted <= set(allowed_scopes):
                return None
            if requested_scope:
                wanted = requested_scope.split()
                if not wanted or not (set(wanted) <= granted):
                    raise _InvalidScopeError("requested scope exceeds grant")
                deduped: list[str] = []
                for item in wanted:
                    if item not in deduped:
                        deduped.append(item)
                scope = " ".join(deduped)

            new_record = {
                "client_id": client_id,
                "scope": scope,
                "expires_at": expires_at,
            }
            tokens.pop(old_hash, None)
            tokens[new_hash] = new_record
            data["refresh_tokens"] = {
                key: value
                for key, value in tokens.items()
                if isinstance(value, dict) and float(value.get("expires_at") or 0) > now
            }
            try:
                self._write(data)
            except OAuthError:
                raise
            except OSError as exc:
                raise OAuthError("OAuth state file is not writable") from exc
            return new_record

    def count(self) -> int:
        with self._lock:
            return len(self._read()["refresh_tokens"])


# ---------------------------------------------------------------------------
# Login throttling
# ---------------------------------------------------------------------------


class LoginRateLimiter:
    """Single-owner failure limiter (fixed-window count + lockout)."""

    def __init__(
        self,
        *,
        max_failures: int = _LOGIN_MAX_FAILURES,
        window: float = _LOGIN_WINDOW,
        lockout: float = _LOGIN_LOCKOUT,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.max_failures = max_failures
        self.window = window
        self.lockout = lockout
        self.clock = clock
        self._failures: deque[float] = deque()
        self._locked_until = 0.0

    def locked_for(self) -> int:
        remaining = self._locked_until - self.clock()
        return max(0, int(remaining) + (1 if remaining > 0 else 0))

    def is_locked(self) -> bool:
        return self.locked_for() > 0

    def record_failure(self) -> None:
        now = self.clock()
        while self._failures and now - self._failures[0] > self.window:
            self._failures.popleft()
        self._failures.append(now)
        if len(self._failures) >= self.max_failures:
            self._locked_until = now + self.lockout
            self._failures.clear()

    def reset(self) -> None:
        self._failures.clear()
        self._locked_until = 0.0


# ---------------------------------------------------------------------------
# Provider
# ---------------------------------------------------------------------------


@dataclass
class _AuthCode:
    client_id: str
    redirect_uri: str
    code_challenge: str
    scope: str
    expires_at: float


def _form_value(form: Mapping[str, Any], key: str) -> str:
    value = form.get(key)
    return value if isinstance(value, str) else ""


def _valid_state(value: str) -> bool:
    """Accept RFC 6749's visible-ASCII state values, including long JWT/base64url.

    Gemini's web client uses a state close to 1000 characters.  The previous
    1024-character cap was too tight for wrappers that add their own prefix and
    for longer JWT encodings; 4096 is still a bounded value and keeps the
    authorization form small.
    """

    return len(value) <= 4096 and all(0x20 <= ord(ch) <= 0x7E for ch in value)


def _append_query(uri: str, params: list[tuple[str, str]]) -> str:
    parsed = urlsplit(uri)
    query = parse_qsl(parsed.query, keep_blank_values=True)
    query.extend(params)
    return urlunsplit((parsed.scheme, parsed.netloc, parsed.path, urlencode(query), ""))


def _escape(value: str) -> str:
    return html.escape(value, quote=True)


def _safe_eq(left: str, right: str) -> bool:
    """Constant-time string comparison that tolerates non-ASCII input."""

    try:
        return hmac.compare_digest(left.encode("utf-8"), right.encode("utf-8"))
    except (AttributeError, UnicodeEncodeError):
        return False


class OAuthProvider:
    """Authorization-server behavior used by the ASGI routes and the verifier."""

    def __init__(
        self,
        config: OAuthConfig,
        state_path: str | os.PathLike[str],
        *,
        read_only: bool,
        mcp_path: str,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.config = config
        self.public_url = config.public_url
        self.mcp_path = mcp_path
        self.resource = f"{self.public_url}{mcp_path}"
        self.read_only = read_only
        self.scopes = (READ_SCOPE,) if read_only else (READ_SCOPE, WRITE_SCOPE)
        self.scope = " ".join(self.scopes)
        self.state = OAuthStateStore(state_path)
        self.clock = clock
        self.rate_limiter = LoginRateLimiter(clock=clock)
        self._codes: dict[str, _AuthCode] = {}
        self._csrf: dict[str, float] = {}
        self._lock = threading.Lock()
        self._auth_locks: dict[int, asyncio.Lock] = {}

    def _get_auth_lock(self) -> asyncio.Lock:
        loop_id = id(asyncio.get_running_loop())
        with self._lock:
            lock = self._auth_locks.get(loop_id)
            if lock is None:
                lock = asyncio.Lock()
                self._auth_locks[loop_id] = lock
            return lock

    # -- metadata / challenge ---------------------------------------------
    @property
    def challenge(self) -> str:
        return (
            'Bearer resource_metadata="'
            f"{self.public_url}/.well-known/oauth-protected-resource"
            '"'
        )

    @property
    def protected_resource_path(self) -> str:
        return "/.well-known/oauth-protected-resource"

    @property
    def protected_resource_path_for_mcp(self) -> str:
        return f"{self.protected_resource_path}{self.mcp_path}"

    @property
    def public_paths(self) -> frozenset[str]:
        return frozenset(
            {
                self.protected_resource_path,
                self.protected_resource_path_for_mcp,
                "/.well-known/oauth-authorization-server",
                "/oauth/authorize",
                "/oauth/token",
            }
        )

    def protected_resource_metadata(self) -> dict[str, Any]:
        return {
            "resource": self.resource,
            "authorization_servers": [self.public_url],
            "bearer_methods_supported": ["header"],
            "scopes_supported": list(self.scopes),
        }

    def authorization_server_metadata(self) -> dict[str, Any]:
        return {
            "issuer": self.public_url,
            "authorization_endpoint": f"{self.public_url}/oauth/authorize",
            "token_endpoint": f"{self.public_url}/oauth/token",
            "response_types_supported": ["code"],
            "grant_types_supported": ["authorization_code", "refresh_token"],
            "code_challenge_methods_supported": ["S256"],
            "token_endpoint_auth_methods_supported": [
                "client_secret_basic",
                "client_secret_post",
            ],
            "scopes_supported": list(self.scopes),
        }

    # -- token verification ------------------------------------------------
    def issue_access_token(self, scope: str, *, now: float | None = None) -> str:
        issued = int(now if now is not None else self.clock())
        payload = {
            "sub": "owner",
            "cid": self.config.client_id,
            "scope": scope,
            "iat": issued,
            "exp": issued + self.config.access_ttl,
            "jti": secrets.token_urlsafe(12),
            "typ": "access",
        }
        body = _b64e(
            json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        )
        signing_input = f"{_ACCESS_PREFIX}{body}"
        signature = hmac.new(
            self.config.signing_key.encode("utf-8"),
            signing_input.encode("ascii"),
            hashlib.sha256,
        ).digest()
        return f"{signing_input}.{_b64e(signature)}"

    def verify_access_token_scopes(self, token: str) -> frozenset[str] | None:
        if not isinstance(token, str) or not token.startswith(_ACCESS_PREFIX):
            return None
        parts = token.split(".")
        if len(parts) != 3:
            return None
        _, body, supplied = parts
        signing_input = f"{_ACCESS_PREFIX}{body}"
        try:
            signing_bytes = signing_input.encode("ascii")
        except UnicodeEncodeError:
            return None
        expected = _b64e(
            hmac.new(
                self.config.signing_key.encode("utf-8"),
                signing_bytes,
                hashlib.sha256,
            ).digest()
        )
        if not _safe_eq(supplied, expected):
            return None
        try:
            payload = json.loads(_b64d(body).decode("utf-8"))
        except (ValueError, TypeError, UnicodeDecodeError):
            return None
        if not isinstance(payload, dict):
            return None
        if payload.get("typ") != "access" or payload.get("sub") != "owner":
            return None
        if payload.get("cid") != self.config.client_id:
            return None
        try:
            expires = float(payload["exp"])
        except (KeyError, TypeError, ValueError):
            return None
        if expires <= self.clock():
            return None
        scopes = frozenset(str(payload.get("scope") or "").split())
        if not (scopes <= set(self.scopes)):
            return None
        return scopes

    def verify_access_token(self, token: str) -> bool:
        return self.verify_access_token_scopes(token) is not None

    def _new_refresh_token(self, scope: str, *, now: float) -> str:
        token = _REFRESH_PREFIX + secrets.token_urlsafe(32)
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        record = {
            "client_id": self.config.client_id,
            "scope": scope,
            "expires_at": now + self.config.refresh_ttl,
        }
        self.state.add_refresh(token_hash, record, now=now)
        return token

    def _token_response(
        self, scope: str, *, now: float, refresh_token: str | None = None
    ) -> JSONResponse:
        access = self.issue_access_token(scope, now=now)
        refresh = (
            refresh_token
            if refresh_token is not None
            else self._new_refresh_token(scope, now=now)
        )
        return JSONResponse(
            {
                "access_token": access,
                "token_type": "Bearer",
                "expires_in": self.config.access_ttl,
                "refresh_token": refresh,
                "scope": scope,
            },
            headers={
                "Cache-Control": "no-store",
                "Pragma": "no-cache",
            },
        )

    def _token_error(
        self, error: str, description: str, *, status: int = 400, basic: bool = False
    ) -> JSONResponse:
        headers = {"Cache-Control": "no-store", "Pragma": "no-cache"}
        if basic:
            headers["WWW-Authenticate"] = 'Basic realm="eventmem-oauth"'
        return JSONResponse(
            {"error": error, "error_description": description},
            status_code=status,
            headers=headers,
        )

    # -- authorization request --------------------------------------------
    def _resource_matches(self, value: str) -> bool:
        """Accept the canonical MCP resource, tolerating a trailing slash."""

        return value.rstrip("/") == self.resource.rstrip("/")

    def _parse_authorize(
        self, values: Mapping[str, Any]
    ) -> tuple[dict[str, str] | None, str | None]:
        response_type = _form_value(values, "response_type")
        client_id = _form_value(values, "client_id")
        redirect_uri = _form_value(values, "redirect_uri")
        state = _form_value(values, "state")
        resource = _form_value(values, "resource").strip()
        code_challenge = _form_value(values, "code_challenge")
        challenge_method = _form_value(values, "code_challenge_method") or "S256"
        requested_scope = _form_value(values, "scope").strip()

        if response_type != "code":
            return None, "response_type 必须为 code"
        if not client_id or not _safe_eq(client_id, self.config.client_id):
            return None, "client_id 无效"
        if not redirect_uri or redirect_uri not in self.config.allowed_redirect_uris:
            return None, "redirect_uri 不在允许列表中"
        if not _valid_state(state):
            return None, "state 参数无效"
        if resource and not self._resource_matches(resource):
            return None, "resource 参数与服务不匹配"
        if challenge_method != "S256" or not _PKCE_RE.fullmatch(code_challenge):
            return None, "PKCE 必须使用 S256（43-128 位 code_challenge）"
        if requested_scope:
            requested = set(requested_scope.split())
            if not requested <= set(self.scopes):
                return None, "请求的 scope 不受支持"
            scope = " ".join(s for s in self.scopes if s in requested)
        else:
            scope = self.scope
        return {
            "response_type": response_type,
            "client_id": client_id,
            "redirect_uri": redirect_uri,
            "state": state,
            "resource": resource,
            "code_challenge": code_challenge,
            "code_challenge_method": "S256",
            "scope": scope,
        }, None

    def _page(
        self,
        *,
        values: Mapping[str, str],
        csrf: str,
        title: str,
        error: str = "",
        status: int = 200,
        retry_after: int | None = None,
    ) -> HTMLResponse:
        client = _escape(values.get("client_id", ""))
        redirect_uri = _escape(values.get("redirect_uri", ""))
        mode = "READ-ONLY" if self.read_only else "READ-WRITE"
        error_html = (
            f'<p class="error" role="alert">{_escape(error)}</p>' if error else ""
        )
        hidden = "\n".join(
            f'<input type="hidden" name="{_escape(key)}" value="{_escape(value)}">'
            for key, value in (
                ("csrf", csrf),
                ("response_type", values.get("response_type", "code")),
                ("client_id", values.get("client_id", "")),
                ("redirect_uri", values.get("redirect_uri", "")),
                ("state", values.get("state", "")),
                ("resource", values.get("resource", "")),
                ("scope", values.get("scope", "")),
                ("code_challenge", values.get("code_challenge", "")),
                ("code_challenge_method", "S256"),
            )
        )
        body = f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{_escape(title)}</title>
<style>
:root {{ color-scheme: light dark; }}
body {{ font: 16px/1.5 system-ui, sans-serif; max-width: 34rem; margin: 3rem auto; padding: 0 1.2rem; }}
.card {{ border: 1px solid #8884; border-radius: 12px; padding: 1.4rem; }}
h1 {{ font-size: 1.3rem; margin: 0 0 1rem; }}
dt {{ font-weight: 600; margin-top: .6rem; }}
dd {{ margin: .1rem 0 .6rem; overflow-wrap: anywhere; }}
.error {{ color: #b00020; }}
button {{ font: inherit; padding: .55rem 1.2rem; border-radius: 8px; cursor: pointer; }}
input[type=password] {{ font: inherit; padding: .5rem; width: 100%; box-sizing: border-box; }}
</style>
</head>
<body>
<main class="card">
<h1>{_escape(title)}</h1>
<p>eventmem 请求授权。确认后将允许该客户端访问本机记忆服务。</p>
<dl>
<dt>客户端</dt><dd>{client}</dd>
<dt>回调地址</dt><dd>{redirect_uri}</dd>
<dt>权限</dt><dd>{mode}</dd>
</dl>
{error_html}
<form method="post" action="/oauth/authorize">
{hidden}
<p><label for="password">单用户管理密码</label></p>
<p><input id="password" name="password" type="password" autocomplete="current-password" required autofocus></p>
<p><button type="submit">授权</button></p>
</form>
<p><small>仅限服务所有者本人使用。密码不会被记录。</small></p>
</main>
</body>
</html>"""
        headers = {
            "Cache-Control": "no-store",
            "Pragma": "no-cache",
            "Content-Security-Policy": (
                "default-src 'none'; style-src 'unsafe-inline'; "
                "frame-ancestors 'none'; base-uri 'none'"
            ),
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "same-origin",
            "X-Content-Type-Options": "nosniff",
        }
        if retry_after is not None:
            headers["Retry-After"] = str(retry_after)
        return HTMLResponse(body, status_code=status, headers=headers)

    def _new_csrf(self) -> str:
        now = self.clock()
        with self._lock:
            self._csrf = {
                token: expires
                for token, expires in self._csrf.items()
                if expires > now
            }
            token = secrets.token_urlsafe(32)
            self._csrf[token] = now + _CSRF_TTL
            return token

    def _consume_csrf(self, cookie_token: str, form_token: str) -> bool:
        if not cookie_token or not form_token:
            return False
        if not _safe_eq(cookie_token, form_token):
            return False
        now = self.clock()
        with self._lock:
            expires = self._csrf.pop(cookie_token, None)
        return expires is not None and expires > now

    def _check_csrf(self, request: Request, form: Mapping[str, Any]) -> bool:
        cookie_token = request.cookies.get(_CSRF_COOKIE, "")
        form_token = _form_value(form, "csrf")
        if not cookie_token or not form_token:
            return False
        if not _safe_eq(cookie_token, form_token):
            return False
        now = self.clock()
        with self._lock:
            expires = self._csrf.get(cookie_token)
        return expires is not None and expires > now

    def _take_csrf(self, token: str) -> None:
        with self._lock:
            self._csrf.pop(token, None)

    async def authorize_get(self, request: Request) -> Response:
        values, error = self._parse_authorize(request.query_params)
        if values is None:
            return self._page(
                values={},
                csrf="",
                title="授权请求无效",
                error=error or "invalid_request",
                status=400,
            )
        csrf = self._new_csrf()
        response = self._page(values=values, csrf=csrf, title="授权 eventmem 访问")
        response.set_cookie(
            _CSRF_COOKIE,
            csrf,
            max_age=_CSRF_TTL,
            httponly=True,
            samesite="lax",
            secure=self.public_url.startswith("https://"),
            path="/oauth",
        )
        return response

    async def authorize(self, request: Request) -> Response:
        """Dispatch the GET form and POST confirmation to their handlers."""

        if request.method.upper() == "POST":
            return await self.authorize_post(request)
        return await self.authorize_get(request)

    async def authorize_post(self, request: Request) -> Response:
        try:
            form = await request.form()
        except Exception:
            return self._page(
                values={},
                csrf="",
                title="授权请求无效",
                error="无法解析表单",
                status=400,
            )
        values, error = self._parse_authorize(form)
        if values is None:
            return self._page(
                values={},
                csrf="",
                title="授权请求无效",
                error=error or "invalid_request",
                status=400,
            )
        if not self._consume_csrf(
            request.cookies.get(_CSRF_COOKIE, ""), _form_value(form, "csrf")
        ):
            return self._page(
                values=values,
                csrf="",
                title="授权请求无效",
                error="CSRF 校验失败，请重新打开授权页",
                status=403,
            )
        password = _form_value(form, "password")
        async with self._get_auth_lock():
            locked = self.rate_limiter.locked_for()
            if locked:
                return self._page(
                    values=values,
                    csrf="",
                    title="尝试次数过多",
                    error="密码错误次数过多，请稍后再试。",
                    status=429,
                    retry_after=locked,
                )
            if not await asyncio.to_thread(self.config.password.verify, password):
                self.rate_limiter.record_failure()
                logger.warning("OAuth owner password check failed")
                next_csrf = self._new_csrf()
                response = self._page(
                    values=values,
                    csrf=next_csrf,
                    title="授权 eventmem 访问",
                    error="密码错误。",
                    status=401,
                )
                response.set_cookie(
                    _CSRF_COOKIE,
                    next_csrf,
                    max_age=_CSRF_TTL,
                    httponly=True,
                    samesite="lax",
                    secure=self.public_url.startswith("https://"),
                    path="/oauth",
                )
                return response
            self.rate_limiter.reset()
        code = secrets.token_urlsafe(32)
        now = self.clock()
        with self._lock:
            # Drop expired codes as we go; this dict is tiny by design.
            self._codes = {
                key: value for key, value in self._codes.items() if value.expires_at > now
            }
            self._codes[code] = _AuthCode(
                client_id=values["client_id"],
                redirect_uri=values["redirect_uri"],
                code_challenge=values["code_challenge"],
                scope=values["scope"],
                expires_at=now + _CODE_TTL,
            )
        params = [("code", code)]
        if values["state"]:
            params.append(("state", values["state"]))
        location = _append_query(values["redirect_uri"], params)
        logger.info("OAuth authorization code issued")
        return RedirectResponse(location, status_code=302)

    # -- token endpoint ----------------------------------------------------
    @staticmethod
    def _basic_credentials(header: str) -> tuple[str, str] | None:
        scheme, separator, encoded = header.partition(" ")
        if not separator or scheme.lower() != "basic":
            return None
        try:
            raw = encoded.strip()
            raw += "=" * (-len(raw) % 4)
            decoded = base64.b64decode(raw, validate=True).decode("utf-8")
        except (ValueError, UnicodeDecodeError):
            return None
        client_id, separator, secret = decoded.partition(":")
        if not separator:
            return None
        return client_id, secret

    def _authenticate_client(
        self, request: Request, form: Mapping[str, Any]
    ) -> tuple[str, str] | None:
        header = request.headers.get("authorization", "")
        if header:
            return self._basic_credentials(header)
        client_id = _form_value(form, "client_id")
        secret = _form_value(form, "client_secret")
        return (client_id, secret) if client_id or secret else None

    def _verify_pkce(self, verifier: str, challenge: str) -> bool:
        if not _PKCE_RE.fullmatch(verifier):
            return False
        digest = hashlib.sha256(verifier.encode("ascii")).digest()
        return hmac.compare_digest(_b64e(digest), challenge)

    async def token(self, request: Request) -> Response:
        try:
            form = await request.form()
        except Exception:
            return self._token_error("invalid_request", "无法解析表单")
        credentials = self._authenticate_client(request, form)
        if credentials is None:
            return self._token_error(
                "invalid_client", "缺少客户端凭据", status=401, basic=True
            )
        client_id, client_secret = credentials
        id_ok = _safe_eq(client_id, self.config.client_id)
        secret_ok = _safe_eq(client_secret, self.config.client_secret)
        if not (id_ok and secret_ok):
            logger.warning("OAuth token request rejected: invalid client credentials")
            return self._token_error(
                "invalid_client", "客户端凭据无效", status=401, basic=True
            )

        grant_type = _form_value(form, "grant_type")
        resource = _form_value(form, "resource").strip()
        if resource and not self._resource_matches(resource):
            return self._token_error("invalid_target", "resource 参数与服务不匹配")
        now = self.clock()
        if grant_type == "authorization_code":
            code = _form_value(form, "code")
            redirect_uri = _form_value(form, "redirect_uri")
            verifier = _form_value(form, "code_verifier")
            with self._lock:
                record = self._codes.pop(code, None)
            if record is None or record.expires_at <= now:
                return self._token_error("invalid_grant", "授权码无效或已过期")
            if not _safe_eq(record.client_id, client_id) or redirect_uri != record.redirect_uri:
                return self._token_error("invalid_grant", "授权码与客户端/回调地址不匹配")
            if not self._verify_pkce(verifier, record.code_challenge):
                return self._token_error("invalid_grant", "PKCE 校验失败")
            try:
                return self._token_response(record.scope, now=now)
            except OAuthError as exc:
                logger.error("OAuth token issuance failed: %s", exc)
                return self._token_error("server_error", "无法保存刷新令牌", status=500)

        if grant_type == "refresh_token":
            token = _form_value(form, "refresh_token")
            if not token.startswith(_REFRESH_PREFIX):
                return self._token_error("invalid_grant", "刷新令牌无效")
            requested_scope = _form_value(form, "scope").strip()
            digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
            new_refresh = _REFRESH_PREFIX + secrets.token_urlsafe(32)
            new_digest = hashlib.sha256(new_refresh.encode("utf-8")).hexdigest()
            try:
                record = self.state.rotate_refresh(
                    digest,
                    new_digest,
                    client_id=client_id,
                    now=now,
                    default_scope=self.scope,
                    allowed_scopes=self.scopes,
                    expires_at=now + self.config.refresh_ttl,
                    requested_scope=requested_scope,
                )
            except _InvalidScopeError:
                return self._token_error("invalid_scope", "请求的 scope 超出原授权范围")
            except OAuthError as exc:
                logger.error("OAuth token rotation failed: %s", exc)
                return self._token_error("server_error", "无法保存刷新令牌", status=500)
            if record is None:
                return self._token_error("invalid_grant", "刷新令牌无效或已过期")
            scope = str(record["scope"])
            return self._token_response(
                scope, now=now, refresh_token=new_refresh
            )

        return self._token_error("unsupported_grant_type", "不支持的 grant_type")

    # -- discovery ---------------------------------------------------------
    async def authorize_metadata(self, request: Request) -> Response:
        return JSONResponse(
            self.authorization_server_metadata(),
            headers={"Cache-Control": "public, max-age=300"},
        )

    async def protected_resource(self, request: Request) -> Response:
        return JSONResponse(
            self.protected_resource_metadata(),
            headers={"Cache-Control": "public, max-age=300"},
        )


class OAuthBearerAuthenticator:
    """Adapt :class:`OAuthProvider` to the existing authenticator protocol."""

    def __init__(self, provider: OAuthProvider) -> None:
        self.provider = provider

    async def authenticate(self, scope: Any) -> bool:
        from starlette.datastructures import Headers

        raw = Headers(scope=scope).get("authorization", "")
        scheme, separator, credentials = raw.partition(" ")
        if not separator or scheme.lower() != "bearer":
            return False
        scopes = self.provider.verify_access_token_scopes(credentials.strip())
        if scopes is None:
            return False
        scope.setdefault("state", {})["auth_scopes"] = scopes
        return True


def provider_from_settings(
    settings: Settings,
    *,
    clock: Callable[[], float] = time.time,
) -> OAuthProvider:
    """Load config and construct the provider for an OAuth-mode HTTP server."""

    config = load_oauth_config(settings.oauth_config)
    if settings.public_url and settings.public_url != config.public_url:
        logger.warning(
            "public URL differs from the oauth config; using --public-url %s",
            settings.public_url,
        )
        config = OAuthConfig(
            client_id=config.client_id,
            client_secret=config.client_secret,
            signing_key=config.signing_key,
            public_url=settings.public_url,
            password=config.password,
            allowed_redirect_uris=config.allowed_redirect_uris,
            access_ttl=config.access_ttl,
            refresh_ttl=config.refresh_ttl,
        )
    return OAuthProvider(
        config,
        settings.oauth_state,
        read_only=settings.read_only,
        mcp_path=settings.http_path,
        clock=clock,
    )
