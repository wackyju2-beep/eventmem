#!/bin/sh
# eventmem - single-machine installer and Hermes adapter linker for Linux/macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh
#   ./install.sh                  # full install: venv, core[vector]+pyyaml, daemon service, auto-link Hermes
#   ./install.sh --links-only     # dev mode: only link Hermes plugins into ${HERMES_HOME:-$HOME/.hermes}
#   ./install.sh --uninstall      # stop daemon and remove service/launcher (data kept)
set -eu

DEFAULT_REPO_URL="https://github.com/wackyju2-beep/eventmem.git"
DEFAULT_PORT="9123"

MODE="full"
CLI_HERMES_HOME=""
PORT="${EVENTMEM_DAEMON_PORT:-$DEFAULT_PORT}"
NO_VECTOR="0"
NO_SERVICE="0"
REQUIRE_TOKEN="0"
SHOW_HELP="0"

say_step() { printf '==> %s\n' "$1"; }
say_ok()   { printf '    %s\n' "$1"; }
say_warn() { printf '    warning: %s\n' "$1" >&2; }
say_err()  { printf 'install.sh: %s\n' "$1" >&2; }

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Options:
  --links-only          Dev mode: only symlink Hermes plugins (no venv/service)
  --hermes-home PATH    Override HERMES_HOME (default: $HERMES_HOME or ~/.hermes)
  --port PORT           Daemon loopback port (default: 9123)
  --no-vector           Install eventmem-core without [vector] extras (FTS5 only)
  --no-service          Install venv and packages without starting the daemon service
  --require-token       Generate daemon.token and require Bearer auth on daemon routes
  --uninstall           Stop daemon and remove systemd unit/launcher (keeps database)
  -h, --help            Show this help message
EOF
}

is_valid_port() {
  case "$1" in
    ''|*[!0-9]*) return 1 ;;
  esac
  [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

parse_args() {
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --links-only)
        MODE="links-only"
        ;;
      --uninstall)
        MODE="uninstall"
        ;;
      --hermes-home)
        shift
        [ "$#" -gt 0 ] || { say_err "--hermes-home requires a path"; exit 2; }
        CLI_HERMES_HOME="$1"
        ;;
      --hermes-home=*)
        CLI_HERMES_HOME="${1#--hermes-home=}"
        ;;
      --port)
        shift
        [ "$#" -gt 0 ] || { say_err "--port requires a port number"; exit 2; }
        PORT="$1"
        ;;
      --port=*)
        PORT="${1#--port=}"
        ;;
      --no-vector)
        NO_VECTOR="1"
        ;;
      --no-service)
        NO_SERVICE="1"
        ;;
      --require-token)
        REQUIRE_TOKEN="1"
        ;;
      -h|--help)
        SHOW_HELP="1"
        ;;
      *)
        say_err "unknown option: $1 (see --help)"
        exit 2
        ;;
    esac
    shift
  done

  if ! is_valid_port "$PORT"; then
    say_err "invalid port: $PORT"
    exit 2
  fi
}

is_repo_root() {
  [ -n "$1" ] && [ -f "$1/core/pyproject.toml" ] && [ -d "$1/adapters/hermes/eventmem" ]
}

resolve_script_dir() {
  _prog="$1"
  _base=$(basename -- "$_prog")
  case "$_base" in
    sh|dash|bash|zsh|ksh|-*) return 1 ;;
  esac
  [ -f "$_prog" ] || return 1
  _dir=$(dirname -- "$_prog")
  (CDPATH= cd -- "$_dir" && pwd)
}

sh_quote() {
  printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"
}

systemd_quote_exec() {
  _escaped=$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/%/%%/g; s/\$/\$\$/g')
  printf '"%s"' "$_escaped"
}

systemd_quote_env() {
  _escaped=$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g; s/%/%%/g')
  printf '"%s"' "$_escaped"
}

bootstrap_repo() {
  _app_dir="${EVENTMEM_APP_DIR:-$HOME/.local/share/eventmem}"
  _repo_url="${EVENTMEM_REPO_URL:-$DEFAULT_REPO_URL}"

  if [ "${EVENTMEM_BOOTSTRAPPED:-0}" = "1" ]; then
    say_err "bootstrap target does not look like an eventmem repository: $_app_dir"
    exit 1
  fi

  if ! command -v git >/dev/null 2>&1; then
    say_err "git is required to clone or update eventmem into $_app_dir"
    exit 1
  fi

  if [ -e "$_app_dir" ]; then
    if [ -e "$_app_dir/.git" ] && git -C "$_app_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
      _dirty=$(git -C "$_app_dir" status --porcelain 2>/dev/null || printf 'dirty')
      if [ -n "$_dirty" ]; then
        say_warn "dirty checkout in $_app_dir; skipping git update to preserve local changes"
      else
        say_step "updating $_app_dir (fast-forward)"
        if ! git -C "$_app_dir" pull --ff-only; then
          say_err "could not fast-forward $_app_dir; resolve local git state and retry"
          exit 1
        fi
      fi
    elif [ -d "$_app_dir" ] && [ -z "$(ls -A "$_app_dir" 2>/dev/null)" ]; then
      say_step "cloning eventmem into $_app_dir"
      git clone "$_repo_url" "$_app_dir"
    else
      say_err "$_app_dir already exists and is not a git checkout; refusing to overwrite"
      exit 1
    fi
  else
    say_step "cloning eventmem into $_app_dir"
    mkdir -p "$(dirname -- "$_app_dir")"
    git clone "$_repo_url" "$_app_dir"
  fi

  if [ ! -f "$_app_dir/install.sh" ] || ! is_repo_root "$_app_dir"; then
    say_err "cloned checkout does not contain eventmem installer: $_app_dir"
    exit 1
  fi

  EVENTMEM_BOOTSTRAPPED=1
  export EVENTMEM_BOOTSTRAPPED
  exec sh "$_app_dir/install.sh" "$@"
}

find_python() {
  if [ -n "${EVENTMEM_PYTHON:-}" ]; then
    if ! command -v "$EVENTMEM_PYTHON" >/dev/null 2>&1 && [ ! -x "$EVENTMEM_PYTHON" ]; then
      say_err "EVENTMEM_PYTHON not found or not executable: $EVENTMEM_PYTHON"
      return 1
    fi
    if "$EVENTMEM_PYTHON" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; then
      if [ -x "$EVENTMEM_PYTHON" ]; then
        printf '%s\n' "$EVENTMEM_PYTHON"
      else
        command -v "$EVENTMEM_PYTHON"
      fi
      return 0
    fi
    say_err "EVENTMEM_PYTHON must be Python 3.11 or newer: $EVENTMEM_PYTHON"
    return 1
  fi

  for _cand in python3.13 python3.12 python3.11 python3 python; do
    if command -v "$_cand" >/dev/null 2>&1; then
      if "$_cand" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; then
        command -v "$_cand"
        return 0
      fi
    fi
  done
  return 1
}

link_one() {
  _target="$1"
  _link="$2"
  _home_dir="$3"
  if [ ! -e "$_target" ]; then
    say_err "$_target not found -- is this the repository root?"
    exit 1
  fi
  mkdir -p "$(dirname -- "$_link")"
  if [ -e "$_link" ] && [ ! -L "$_link" ]; then
    # Never leave the backup inside a scan root: the host loads every subdirectory, so a
    # stale copy with the same plugin id is a duplicate-id error at startup.
    _backup="$_home_dir/plugin-backups/$(basename -- "$(dirname -- "$_link")")-$(basename -- "$_link").bak-$(date +%Y%m%d-%H%M%S)"
    mkdir -p "$(dirname -- "$_backup")"
    mv "$_link" "$_backup"
    say_ok "moved existing directory to $_backup (outside plugin scan roots)"
  fi
  ln -sfn "$_target" "$_link"
  say_ok "linked $_link -> $_target"
}

link_hermes() {
  _repo="$1"
  _home_dir="$2"
  say_step "linking Hermes plugins into $_home_dir"
  link_one "$_repo/adapters/hermes/eventmem" \
           "$_home_dir/plugins/eventmem" "$_home_dir"
  link_one "$_repo/adapters/hermes/eventmem-graph" \
           "$_home_dir/plugins/eventmem-graph" "$_home_dir"
  link_one "$_repo/adapters/hermes/desktop-plugins/eventmem-graph" \
           "$_home_dir/desktop-plugins/eventmem-graph" "$_home_dir"
  link_one "$_repo/adapters/hermes/eventmem-gui" \
           "$_home_dir/plugins/eventmem-gui" "$_home_dir"
  link_one "$_repo/adapters/hermes/desktop-plugins/eventmem-gui" \
           "$_home_dir/desktop-plugins/eventmem-gui" "$_home_dir"
}

print_hermes_next_steps() {
  _repo="$1"
  _url="$2"
  cat <<EOF

Hermes integration
  1. Merge into \${HERMES_HOME:-\$HOME/.hermes}/config.yaml:
       memory:
         provider: 'eventmem'
       plugins:
         enabled: [eventmem-graph, eventmem-gui]   # both are required
         entries:
           eventmem:
             settings: {}     # optional; core defaults apply

  2. Restart the Hermes host processes (dashboard / gateway / desktop).
     Desktop plugins: Cmd/Ctrl-K -> Reload desktop plugins.
  3. Console URL: $_url/ (or status bar chip "记忆后台" / <dashboard>/api/plugins/eventmem-gui/)
EOF
}

probe_health() {
  _py="$1"
  _url="$2"
  _token_path="$3"
  "$_py" - "$_url" "$_token_path" <<'PY'
import json
import os
import sys
import urllib.request

url = sys.argv[1].rstrip("/") + "/api/health"
token_path = sys.argv[2]
headers = {}
if token_path and os.path.exists(token_path):
    try:
        with open(token_path, "r", encoding="utf-8-sig") as fh:
            tok = fh.read().strip()
        if tok:
            headers["Authorization"] = "Bearer " + tok
    except OSError:
        pass
try:
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=2.0) as resp:
        data = json.loads(resp.read().decode("utf-8"))
except Exception:
    sys.exit(1)

if not isinstance(data, dict) or data.get("status") != "ok":
    print("NOT_EVENTMEM")
    sys.exit(2)
service = str(data.get("service") or "")
if service and service != "eventmem-daemon":
    print("NOT_EVENTMEM")
    sys.exit(2)
print(str(data.get("db") or ""))
sys.exit(0)
PY
}

same_path() {
  _py="$1"
  _a="$2"
  _b="$3"
  "$_py" - "$_a" "$_b" <<'PY'
import os
import sys

a = os.path.realpath(os.path.expanduser(sys.argv[1]))
b = os.path.realpath(os.path.expanduser(sys.argv[2]))
sys.exit(0 if a == b else 1)
PY
}

wait_for_health() {
  _py="$1"
  _url="$2"
  _token_path="$3"
  _i=0
  while [ "$_i" -lt 30 ]; do
    if probe_health "$_py" "$_url" "$_token_path" >/dev/null 2>&1; then
      return 0
    fi
    sleep 1
    _i=$((_i + 1))
  done
  return 1
}

can_use_systemd_user() {
  [ "$(uname -s)" = "Linux" ] || return 1
  command -v systemctl >/dev/null 2>&1 || return 1
  systemctl --user show-environment >/dev/null 2>&1
}

do_uninstall() {
  _home_dir="$1"
  _data_dir="$_home_dir/eventmem"
  _pid_path="$_data_dir/daemon.pid"
  _launcher_path="$_data_dir/daemon.sh"
  _systemd_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  _unit_path="$_systemd_dir/eventmem-daemon.service"

  say_step "uninstalling eventmem daemon service/launcher"
  if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
    systemctl --user disable --now eventmem-daemon.service >/dev/null 2>&1 || true
    systemctl --user daemon-reload >/dev/null 2>&1 || true
  fi
  if [ -f "$_unit_path" ]; then
    rm -f "$_unit_path"
    if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
      systemctl --user daemon-reload >/dev/null 2>&1 || true
    fi
    say_ok "removed $_unit_path"
  fi
  if [ -f "$_pid_path" ]; then
    _pid=$(cat "$_pid_path" 2>/dev/null || true)
    if [ -n "$_pid" ]; then
      kill "$_pid" >/dev/null 2>&1 || true
      say_ok "stopped daemon (pid $_pid)"
    fi
    rm -f "$_pid_path"
  fi
  if [ -f "$_launcher_path" ]; then
    rm -f "$_launcher_path"
    say_ok "removed $_launcher_path"
  fi
  say_ok "service removed; data kept in $_data_dir"
}

parse_args "$@"

if [ "$SHOW_HELP" = "1" ]; then
  usage
  exit 0
fi

HERMES_EXPLICIT="0"
if [ -n "$CLI_HERMES_HOME" ]; then
  HOME_DIR="$CLI_HERMES_HOME"
  HERMES_EXPLICIT="1"
elif [ -n "${HERMES_HOME:-}" ]; then
  HOME_DIR="$HERMES_HOME"
  HERMES_EXPLICIT="1"
else
  HOME_DIR="$HOME/.hermes"
fi

if [ "$MODE" = "uninstall" ]; then
  do_uninstall "$HOME_DIR"
  exit 0
fi

SCRIPT_DIR=$(resolve_script_dir "$0" 2>/dev/null || true)
if [ -n "$SCRIPT_DIR" ] && is_repo_root "$SCRIPT_DIR"; then
  REPO="$SCRIPT_DIR"
elif is_repo_root "$PWD"; then
  REPO="$PWD"
else
  bootstrap_repo "$@"
fi

REPO=$(CDPATH= cd -- "$REPO" && pwd)
URL="http://127.0.0.1:$PORT"

if [ "$MODE" = "links-only" ]; then
  link_hermes "$REPO" "$HOME_DIR"
  print_hermes_next_steps "$REPO" "$URL"
  exit 0
fi

# Detect whether Hermes exists BEFORE creating $HOME_DIR/eventmem.
SHOULD_LINK_HERMES="0"
if [ "$HERMES_EXPLICIT" = "1" ]; then
  [ -d "$HOME_DIR" ] && SHOULD_LINK_HERMES="1"
elif [ -d "$HOME_DIR" ]; then
  if [ -f "$HOME_DIR/config.yaml" ] || [ -d "$HOME_DIR/plugins" ] || \
     [ -d "$HOME_DIR/desktop-plugins" ] || [ -d "$HOME_DIR/hermes-agent" ] || \
     [ ! -d "$HOME_DIR/eventmem" ]; then
    SHOULD_LINK_HERMES="1"
  fi
fi

DATA_DIR="$HOME_DIR/eventmem"
DB_PATH="$DATA_DIR/events.db"
VENV_DIR="${EVENTMEM_VENV:-$DATA_DIR/venv}"
VENV_PY="$VENV_DIR/bin/python"
DAEMON_CLI="$VENV_DIR/bin/eventmem-daemon"
LOG_PATH="$DATA_DIR/daemon.log"
PID_PATH="$DATA_DIR/daemon.pid"
LAUNCHER_PATH="$DATA_DIR/daemon.sh"
TOKEN_PATH="$DATA_DIR/daemon.token"
SYSTEMD_USER_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_PATH="$SYSTEMD_USER_DIR/eventmem-daemon.service"

printf '\n'
printf 'eventmem installer\n'
printf '  repo: %s\n' "$REPO"
printf '  home: %s\n' "$HOME_DIR"
printf '  venv: %s\n' "$VENV_DIR"
printf '\n'

BASE_PY=$(find_python) || {
  say_err "Python 3.11+ is required (not found on PATH)"
  exit 1
}
BASE_VER=$("$BASE_PY" -c 'import sys; print("%d.%d.%d" % sys.version_info[:3])')
say_ok "python $BASE_VER ($BASE_PY)"

mkdir -p "$DATA_DIR"

USE_TOKEN="0"
if [ "$REQUIRE_TOKEN" = "1" ] || [ -f "$TOKEN_PATH" ]; then
  USE_TOKEN="1"
  if [ "$REQUIRE_TOKEN" = "1" ] || [ ! -f "$TOKEN_PATH" ]; then
    (
      umask 077
      "$BASE_PY" - "$TOKEN_PATH" <<'PY'
import secrets
import sys
with open(sys.argv[1], "w", encoding="ascii") as fh:
    fh.write(secrets.token_hex(32))
PY
    )
    say_ok "generated API token at $TOKEN_PATH"
  fi
fi

if [ ! -x "$VENV_PY" ]; then
  say_step "creating virtualenv: $VENV_DIR"
  if ! "$BASE_PY" -m venv "$VENV_DIR"; then
    say_err "could not create virtualenv at $VENV_DIR (ensure python3-venv is installed)"
    exit 1
  fi
fi

say_step "installing eventmem-core and pyyaml"
PKG_SPEC="$REPO/core"
if [ "$NO_VECTOR" = "0" ]; then
  PKG_SPEC="$REPO/core[vector]"
fi
if ! "$VENV_PY" -m pip install --disable-pip-version-check --quiet -e "$PKG_SPEC"; then
  say_err "pip install failed for $PKG_SPEC"
  exit 1
fi
if ! "$VENV_PY" -m pip install --disable-pip-version-check --quiet pyyaml; then
  say_err "pip install failed for pyyaml"
  exit 1
fi
say_ok "eventmem-core and pyyaml installed"

if [ "$SHOULD_LINK_HERMES" = "1" ]; then
  link_hermes "$REPO" "$HOME_DIR"
fi

SERVICE_KIND="none"
if [ "$NO_SERVICE" = "0" ]; then
  PROBE_RC="0"
  PROBE_OUT=$(probe_health "$VENV_PY" "$URL" "$TOKEN_PATH") || PROBE_RC=$?
  if [ "$PROBE_RC" = "2" ]; then
    say_err "another service is already listening on $URL"
    exit 1
  elif [ "$PROBE_RC" = "0" ] && [ -n "$PROBE_OUT" ]; then
    if ! same_path "$VENV_PY" "$PROBE_OUT" "$DB_PATH"; then
      say_warn "another eventmem daemon already answers on $URL"
      say_warn "  its db: $PROBE_OUT"
      say_warn "  ours:   $DB_PATH"
      say_err "nothing changed; stop that daemon or choose another --port"
      exit 1
    fi
  fi

  if can_use_systemd_user; then
    SERVICE_KIND="systemd"
    UNIT_ACTIVE="0"
    if systemctl --user is-active --quiet eventmem-daemon.service; then
      UNIT_ACTIVE="1"
    elif [ "$PROBE_RC" = "0" ]; then
      say_err "an existing daemon not managed by eventmem-daemon.service already answers on $URL; stop it before switching to systemd or choose another --port"
      exit 1
    fi
    say_step "configuring systemd --user service (eventmem-daemon.service)"
    mkdir -p "$SYSTEMD_USER_DIR"

    if [ -x "$DAEMON_CLI" ]; then
      EXEC_LINE="$(systemd_quote_exec "$DAEMON_CLI")"
    else
      EXEC_LINE="$(systemd_quote_exec "$VENV_PY") -m eventmem_core.daemon"
    fi
    EXEC_LINE="$EXEC_LINE --root $(systemd_quote_exec "$DATA_DIR") --db $(systemd_quote_exec "$DB_PATH") --host 127.0.0.1 --port $PORT"
    if [ "$USE_TOKEN" = "1" ]; then
      EXEC_LINE="$EXEC_LINE --token-file $(systemd_quote_exec "$TOKEN_PATH")"
    fi

    {
      printf '[Unit]\n'
      printf 'Description=eventmem daemon\n'
      printf 'After=network.target\n'
      printf '\n'
      printf '[Service]\n'
      printf 'Type=simple\n'
      printf 'Environment=%s\n' "$(systemd_quote_env "HERMES_HOME=$HOME_DIR")"
      printf 'Environment=%s\n' "$(systemd_quote_env "EVENTMEM_ROOT=$DATA_DIR")"
      printf 'Environment="PYTHONIOENCODING=utf-8"\n'
      printf 'ExecStart=%s\n' "$EXEC_LINE"
      printf 'Restart=on-failure\n'
      printf 'RestartSec=5\n'
      printf '\n'
      printf '[Install]\n'
      printf 'WantedBy=default.target\n'
    } > "$UNIT_PATH"

    systemctl --user daemon-reload
    systemctl --user enable eventmem-daemon.service
    if [ "$UNIT_ACTIVE" = "1" ]; then
      systemctl --user restart eventmem-daemon.service
    else
      systemctl --user start eventmem-daemon.service
    fi

    if ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
      say_err "eventmem-daemon.service did not answer on $URL within 30 s"
      if command -v journalctl >/dev/null 2>&1; then
        journalctl --user -u eventmem-daemon.service -n 20 --no-pager >&2 || true
      fi
      exit 1
    fi
    say_ok "systemd --user unit active: eventmem-daemon.service on $URL"
  else
    SERVICE_KIND="launcher"
    say_step "generating launcher and starting background daemon"
    if [ -x "$DAEMON_CLI" ]; then
      CMD_PREFIX="$(sh_quote "$DAEMON_CLI")"
    else
      CMD_PREFIX="$(sh_quote "$VENV_PY") -m eventmem_core.daemon"
    fi
    TOKEN_ARG=""
    if [ "$USE_TOKEN" = "1" ]; then
      TOKEN_ARG=" --token-file $(sh_quote "$TOKEN_PATH")"
    fi

    {
      printf '#!/bin/sh\n'
      printf '# eventmem daemon launcher - generated by install.sh\n'
      printf 'set -eu\n'
      printf 'export HERMES_HOME=%s\n' "$(sh_quote "$HOME_DIR")"
      printf 'export EVENTMEM_ROOT=%s\n' "$(sh_quote "$DATA_DIR")"
      printf "export PYTHONIOENCODING='utf-8'\n"
      printf 'exec %s --root %s --db %s --host 127.0.0.1 --port %s%s >> %s 2>&1\n' \
        "$CMD_PREFIX" "$(sh_quote "$DATA_DIR")" "$(sh_quote "$DB_PATH")" "$PORT" "$TOKEN_ARG" "$(sh_quote "$LOG_PATH")"
    } > "$LAUNCHER_PATH"
    chmod 755 "$LAUNCHER_PATH"

    if [ "$PROBE_RC" = "0" ]; then
      say_ok "daemon already running on $URL"
    else
      nohup "$LAUNCHER_PATH" </dev/null >/dev/null 2>&1 &
      printf '%s\n' "$!" > "$PID_PATH"
      if ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
        say_err "daemon did not answer on $URL within 30 s; check $LOG_PATH"
        if [ -f "$LOG_PATH" ]; then
          tail -n 15 "$LOG_PATH" >&2 || true
        fi
        exit 1
      fi
      say_ok "background daemon running on $URL (launcher: $LAUNCHER_PATH)"
    fi
  fi

  SELFCHECK="$REPO/tools/selfcheck.py"
  if [ -f "$SELFCHECK" ]; then
    say_step "self-check"
    if [ "$USE_TOKEN" = "1" ]; then
      "$VENV_PY" "$SELFCHECK" --url "$URL" --db "$DB_PATH" --token-file "$TOKEN_PATH"
    else
      "$VENV_PY" "$SELFCHECK" --url "$URL" --db "$DB_PATH"
    fi
  fi
fi

printf '\n'
printf 'Service URL: %s\n' "$URL"
printf '\n'
printf 'Next steps\n'
printf '  1. Open %s in your browser (or via Hermes / DSH Memory console).\n' "$URL"
printf '  2. Model setup (recommended or custom):\n'
printf '     - Recommended bundle: "lev" (ggml-org/lev-GGUF, Q4_K_M ~3.03 GB) + Qwen3-Embedding-0.6B ONNX (~0.63 GB)\n'
printf '       Open %s -> Models, or run:\n' "$URL"
printf '         "%s/bin/eventmem-models" recommended --root "%s"\n' "$VENV_DIR" "$DATA_DIR"
printf '     - Custom model / backend:\n'
printf '       Open %s -> Backends to configure a custom GGUF, local, or remote endpoint, or run:\n' "$URL"
printf '         "%s/bin/eventmem-models" install <name> --repo <hf-repo> --quant <quant> --root "%s"\n' "$VENV_DIR" "$DATA_DIR"
printf '  3. Semantic recall uses the optional ONNX encoder in %s/models (FTS5 works without it).\n' "$DATA_DIR"
if [ "$USE_TOKEN" = "1" ]; then
  printf '  4. API token file: %s\n' "$TOKEN_PATH"
fi
if [ "$SERVICE_KIND" = "systemd" ]; then
  printf '  service: systemctl --user status eventmem-daemon.service\n'
elif [ "$SERVICE_KIND" = "launcher" ]; then
  printf '  launcher: %s\n' "$LAUNCHER_PATH"
  printf '  log:      %s\n' "$LOG_PATH"
fi

if [ "$SHOULD_LINK_HERMES" = "1" ]; then
  print_hermes_next_steps "$REPO" "$URL"
else
  printf '\n  (Hermes directory not detected; run "%s/install.sh --links-only" later if you install Hermes.)\n' "$REPO"
fi
printf '\nDone.\n'
