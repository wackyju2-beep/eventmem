"""CLI entry point for ``eventmem-mcp``."""

from __future__ import annotations

import logging
import sys

import uvicorn

from .config import DEFAULT_HTTP_PATH, ConfigError, Settings, settings_from_args
from .daemon import DaemonClient
from .http import build_http_app
from .log import setup_logging
from .tools import build_server

logger = logging.getLogger("eventmem_mcp")


def run(settings: Settings) -> int:
    """Start the adapter with the configured transport."""

    setup_logging(settings)
    client = DaemonClient(
        settings.daemon_url,
        token=settings.daemon_token,
        timeout=settings.timeout,
        expect_db_id=settings.expect_db_id,
        no_local_launch=settings.no_local_launch,
    )
    mcp = build_server(settings, client)

    if settings.transport == "stdio":
        logger.info("eventmem-mcp starting on stdio (daemon: %s)", settings.daemon_url)
        try:
            mcp.run(transport="stdio")
        except KeyboardInterrupt:
            return 0
        return 0

    app = build_http_app(mcp, settings, daemon_client=client)
    logger.info(
        "eventmem-mcp starting Streamable HTTP on http://%s:%d",
        settings.http_host,
        settings.http_port,
    )
    if settings.http_path == DEFAULT_HTTP_PATH:
        logger.info("MCP path: %s", DEFAULT_HTTP_PATH)
    else:
        # A custom mount path is often a high-entropy secret for pre-release
        # testing; do not put it in logs.
        logger.info("MCP path: custom (not logged; see --path)")
    if settings.read_only:
        logger.info("read-only mode: write tools are not registered")

    try:
        uvicorn.run(
            app,
            host=settings.http_host,
            port=settings.http_port,
            log_config=None,
            log_level=settings.log_level.lower(),
            access_log=False,
            server_header=False,
        )
    except KeyboardInterrupt:
        return 0
    return 0


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if args and args[0] == "oauth-init":
        from .oauth_init import oauth_init_main

        return oauth_init_main(args[1:])
    try:
        settings = settings_from_args(args)
    except ConfigError as exc:
        print(f"eventmem-mcp: {exc}", file=sys.stderr)
        return 2

    try:
        return run(settings)
    except ConfigError as exc:
        print(f"eventmem-mcp: {exc}", file=sys.stderr)
        return 2
    except Exception:
        logger.exception("eventmem-mcp failed to start")
        return 1


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
