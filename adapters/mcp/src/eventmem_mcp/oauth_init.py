"""Interactive/local provisioning for the single-user OAuth config.

Run ``eventmem-mcp oauth-init`` once.  The command stores only a scrypt hash of
the owner password; the generated client secret and signing key are printed once
and then never shown again.  The resulting file must stay outside the repo and
must be mode 0600.
"""

from __future__ import annotations

import argparse
import getpass
import json
import sys
from pathlib import Path

from .config import DEFAULT_OAUTH_CONFIG, ConfigError
from .oauth import create_oauth_config, write_oauth_config


def _read_password(args: argparse.Namespace) -> str:
    if args.password_stdin:
        value = sys.stdin.readline().rstrip("\n")
        if not value:
            raise ConfigError("no password received on stdin")
        return value
    if args.password:
        return args.password
    if not sys.stdin.isatty():
        raise ConfigError(
            "no terminal for a password prompt; use --password-stdin "
            "(or the hidden --password option in automated tests)"
        )
    first = getpass.getpass("eventmem OAuth owner password: ")
    second = getpass.getpass("repeat password: ")
    if first != second:
        raise ConfigError("passwords do not match")
    if len(first) < 8:
        raise ConfigError("password must be at least 8 characters")
    return first


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="eventmem-mcp oauth-init",
        description="create a single-user OAuth config for the eventmem MCP server",
    )
    parser.add_argument(
        "--config",
        default=DEFAULT_OAUTH_CONFIG,
        help=f"config path to create (default: {DEFAULT_OAUTH_CONFIG})",
    )
    parser.add_argument(
        "--public-url",
        required=True,
        help="public HTTPS origin clients use, e.g. https://mint.tailnet.ts.net",
    )
    parser.add_argument(
        "--redirect-uri",
        action="append",
        required=True,
        help="exact OAuth callback URI (repeatable; no wildcards)",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="overwrite an existing config file",
    )
    parser.add_argument(
        "--password-stdin",
        action="store_true",
        help="read the owner password as one line from stdin (for scripts)",
    )
    parser.add_argument(
        "--password",
        default=None,
        help=argparse.SUPPRESS,
    )
    return parser


def oauth_init_main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    target = Path(args.config).expanduser()
    if target.exists() and not args.force:
        print(
            f"eventmem-mcp oauth-init: {target} already exists; pass --force to replace it",
            file=sys.stderr,
        )
        return 2
    try:
        config = create_oauth_config(
            public_url=args.public_url,
            redirect_uris=args.redirect_uri,
            password=_read_password(args),
        )
        write_oauth_config(target, config)
    except ConfigError as exc:
        print(f"eventmem-mcp oauth-init: {exc}", file=sys.stderr)
        return 2
    except OSError as exc:
        print(f"eventmem-mcp oauth-init: cannot write {target}: {exc}", file=sys.stderr)
        return 1

    print(f"eventmem-mcp oauth-init: wrote {target} (mode 0600)")
    print("These values are shown once; do not commit or paste them into chat:")
    print(json.dumps(
        {
            "client_id": config.client_id,
            "client_secret": config.client_secret,
            "redirect_uris": list(config.allowed_redirect_uris),
        },
        ensure_ascii=False,
        indent=2,
    ))
    return 0
