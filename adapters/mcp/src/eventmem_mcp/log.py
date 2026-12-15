"""Logging setup with token / custom-path redaction.

All adapter logs go to stderr; stdout belongs to the stdio MCP transport.
HTTP access logs are disabled at the uvicorn call site, and this filter is the
second layer that removes tokens and a configured high-entropy mount path from
any message or exception text that does get logged.
"""

from __future__ import annotations

import logging
import re
import sys

from .config import DEFAULT_HTTP_PATH, Settings

_AUTH_HEADER_RE = re.compile(
    r"(?i)((?:proxy-)?authorization\s*:\s*)(?:bearer|basic)?\s*[^\s,;]+"
)
_TOKEN_QUERY_RE = re.compile(
    r"(?i)([?&](?:token|access_token|refresh_token|client_secret|"
    r"api_key|key|secret|password|code|state)=)[^&\s]+"
)


class Redactor:
    """Replace configured secrets and the custom mount path in log text."""

    def __init__(self, secrets: list[str], paths: list[str]) -> None:
        replacements: list[tuple[str, str]] = []
        for secret in secrets:
            if secret:
                replacements.append((secret, "[redacted]"))
        for path in paths:
            if path and path != DEFAULT_HTTP_PATH:
                replacements.append((path, "[redacted-path]"))
        # Longest first so a token containing another token is fully replaced.
        self._replacements = sorted(replacements, key=lambda item: len(item[0]), reverse=True)

    def redact(self, text: str) -> str:
        for old, new in self._replacements:
            text = text.replace(old, new)
        text = _AUTH_HEADER_RE.sub(r"\1[redacted]", text)
        text = _TOKEN_QUERY_RE.sub(r"\1[redacted]", text)
        return text


class RedactFilter(logging.Filter):
    """Apply :class:`Redactor` to records before they reach a handler."""

    def __init__(self, redactor: Redactor) -> None:
        super().__init__()
        self.redactor = redactor

    def filter(self, record: logging.LogRecord) -> bool:
        if record.exc_info:
            formatted = logging.Formatter().formatException(record.exc_info)
            record.exc_text = self.redactor.redact(formatted)
            record.exc_info = None
        message = record.getMessage()
        redacted = self.redactor.redact(message)
        if redacted != message:
            record.msg = redacted
            record.args = ()
        return True


def setup_logging(settings: Settings) -> Redactor:
    """Configure stderr logging and return the active redactor."""

    redactor = Redactor(
        secrets=[settings.daemon_token or "", settings.auth_token or ""],
        paths=[settings.http_path],
    )
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    )
    handler.addFilter(RedactFilter(redactor))

    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(getattr(logging, settings.log_level))

    # Uvicorn's default configuration would add its own handlers; with
    # log_config=None it does not, but clear any leftovers just in case.
    for name in (
        "uvicorn",
        "uvicorn.error",
        "uvicorn.access",
        "httpx",
        "httpcore",
        "mcp",
    ):
        logger = logging.getLogger(name)
        logger.handlers[:] = []
        logger.propagate = True

    logging.getLogger("uvicorn.access").setLevel(logging.CRITICAL)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    # At INFO, the MCP SDK can log tool arguments (user memory content); keep
    # it quiet unless the operator explicitly asks for DEBUG.
    logging.getLogger("mcp").setLevel(
        logging.DEBUG if settings.log_level == "DEBUG" else logging.WARNING
    )
    return redactor
