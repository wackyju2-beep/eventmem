"""Validation and runtime filtering for provider-specific request body options.

``extra_body`` is a JSON object merged shallowly into the outgoing request body.  It
must never be able to replace credentials or HTTP headers, and it must stay JSON
serialisable because ``dream_llm`` serialises the final request with ``json.dumps``.
"""

from __future__ import annotations

import json
from typing import Any, Mapping

#: Normalised keys that would override authentication or headers.
FORBIDDEN_KEYS = frozenset({
    "api_key",
    "apikey",
    "authorization",
    "auth",
    "bearer",
    "token",
    "access_token",
    "refresh_token",
    "secret",
    "password",
    "credentials",
    "x_api_key",
    "headers",
    "extra_headers",
    "http_headers",
    "proxy_authorization",
    "cookie",
})


def _normalise(key: Any) -> str:
    return str(key).strip().lower().replace("-", "_")


def _forbidden(key: Any) -> bool:
    normalised = _normalise(key)
    return normalised in FORBIDDEN_KEYS or normalised.endswith("_api_key")


def _validate(value: Any, path: str) -> Any:
    if isinstance(value, Mapping):
        out: dict[str, Any] = {}
        for raw_key, item in value.items():
            if not isinstance(raw_key, str) or not raw_key.strip():
                raise ValueError(f"{path}: keys must be non-empty strings")
            key = raw_key.strip()
            if _forbidden(key):
                raise ValueError(f"{path}.{key}: credential/header fields are not allowed")
            out[key] = _validate(item, f"{path}.{key}")
        return out
    if isinstance(value, (list, tuple)):
        return [_validate(item, f"{path}[]") for item in value]
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    raise ValueError(f"{path}: values must be JSON-serialisable")


def validate_extra_body(value: Any, path: str = "extra_body") -> dict[str, Any]:
    """Return a cleaned ``extra_body`` mapping, rejecting non-objects or secret keys."""
    if value is None:
        return {}
    if not isinstance(value, Mapping):
        raise ValueError(f"{path} must be a JSON object")
    cleaned = _validate(value, path)
    try:
        json.dumps(cleaned, ensure_ascii=False, allow_nan=False)
    except (TypeError, ValueError) as exc:
        raise ValueError(f"{path} must be JSON-serialisable ({exc})") from None
    return cleaned


def _filter(value: Any) -> Any:
    if isinstance(value, Mapping):
        return {str(k): _filter(v) for k, v in value.items() if not _forbidden(k)}
    if isinstance(value, (list, tuple)):
        return [_filter(item) for item in value]
    return value


def safe_extra_body(value: Any) -> dict[str, Any]:
    """Best-effort runtime view: drop credential/header keys at any depth."""
    if not isinstance(value, Mapping):
        return {}
    return _filter(value)
