#!/bin/sh
# eventmem - single-machine installer and Hermes adapter linker for Linux/macOS.
#
#   curl -fsSL https://raw.githubusercontent.com/wackyju2-beep/eventmem/main/install.sh | sh
#   ./install.sh                  # full install: venv, core[vector]+pyyaml, detached daemon (idle timeout 600s)
#   ./install.sh --autostart      # register boot autostart (systemd/LaunchAgents) and run persistent daemon (0)
#   ./install.sh --no-autostart   # remove boot autostart registration (data kept) and run detached (600s)
#   ./install.sh --links-only     # dev mode: only link Hermes plugins into ${HERMES_HOME:-$HOME/.hermes}
#   ./install.sh --uninstall      # stop owned daemon and remove service/launcher (data kept)
set -eu

DEFAULT_REPO_URL="https://github.com/wackyju2-beep/eventmem.git"
DEFAULT_PORT="9123"
DEFAULT_IDLE_TIMEOUT="600"

MODE="full"
AUTOSTART_MODE="default"
CLI_HERMES_HOME=""
PORT="${EVENTMEM_DAEMON_PORT:-$DEFAULT_PORT}"
NO_VECTOR="0"
NO_SERVICE="0"
REQUIRE_TOKEN="0"
ROTATE_TOKEN="0"
SHOW_HELP="0"

say_step() { printf '==> %s\n' "$1"; }
say_ok()   { printf '    %s\n' "$1"; }
say_warn() { printf '    warning: %s\n' "$1" >&2; }
say_err()  { printf 'install.sh: %s\n' "$1" >&2; }

usage() {
  cat <<'EOF'
Usage: install.sh [OPTIONS]

Options:
  --autostart           Register login/boot autostart (systemd/LaunchAgents) and run persistent (idle-timeout 0)
  --no-autostart        Remove installer-owned boot autostart registration (keeps data)
  --links-only          Dev mode: only symlink Hermes plugins (no venv/service)
  --hermes-home PATH    Override HERMES_HOME (default: $HERMES_HOME or ~/.hermes)
  --port PORT           Daemon loopback port (default: 9123)
  --no-vector           Install eventmem-core without [vector] extras (FTS5 only)
  --no-service          Install venv and packages without starting the daemon service
  --require-token       Generate daemon.token if missing and require Bearer auth on daemon routes
  --rotate-token        Replace daemon.token with a new random token and require Bearer auth
  --uninstall           Stop owned daemon and remove autostart/launcher (keeps database)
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
      --autostart)
        if [ "$AUTOSTART_MODE" = "no-autostart" ]; then
          say_err "--autostart and --no-autostart cannot be used together"
          exit 2
        fi
        AUTOSTART_MODE="autostart"
        ;;
      --no-autostart)
        if [ "$AUTOSTART_MODE" = "autostart" ]; then
          say_err "--autostart and --no-autostart cannot be used together"
          exit 2
        fi
        AUTOSTART_MODE="no-autostart"
        ;;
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
      --rotate-token)
        ROTATE_TOKEN="1"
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
    _py_path=""
    case "$EVENTMEM_PYTHON" in
      */*)
        if [ -f "$EVENTMEM_PYTHON" ] && [ -x "$EVENTMEM_PYTHON" ]; then
          _py_path="$EVENTMEM_PYTHON"
        fi
        ;;
      *)
        _py_path=$(command -v "$EVENTMEM_PYTHON" 2>/dev/null || true)
        ;;
    esac
    if [ -z "$_py_path" ]; then
      say_err "EVENTMEM_PYTHON not found or not executable: $EVENTMEM_PYTHON"
      return 1
    fi
    if "$_py_path" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)' >/dev/null 2>&1; then
      printf '%s\n' "$_py_path"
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

find_any_python() {
  if [ -n "${EVENTMEM_PYTHON:-}" ] && command -v "$EVENTMEM_PYTHON" >/dev/null 2>&1; then
    command -v "$EVENTMEM_PYTHON"
    return 0
  fi
  for _cand in python3.13 python3.12 python3.11 python3 python; do
    if command -v "$_cand" >/dev/null 2>&1; then
      command -v "$_cand"
      return 0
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
print(json.dumps({
    "db": str(data.get("db") or ""),
    "pid": data.get("pid") if isinstance(data.get("pid"), int) else "",
    "auth": str(data.get("auth") or ""),
    "idle_timeout": (data.get("lifecycle") or {}).get("idle_timeout") if isinstance(data.get("lifecycle"), dict) else "",
}))
sys.exit(0)
PY
}

health_field() {
  _py="$1"
  _json_str="$2"
  _field="$3"
  "$_py" - "$_json_str" "$_field" <<'PY'
import json
import sys
try:
    data = json.loads(sys.argv[1])
except Exception:
    sys.exit(1)
val = data.get(sys.argv[2], "")
if val is None:
    val = ""
print(str(val))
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

is_owned_daemon_pid() {
  _py="$1"
  _pid="$2"
  _db_path="$3"
  _data_dir="$4"
  _venv_dir="$5"
  "$_py" - "$_pid" "$_db_path" "$_data_dir" "$_venv_dir" <<'PY'
import os
import shlex
import subprocess
import sys

try:
    pid = int(sys.argv[1])
except (TypeError, ValueError):
    sys.exit(1)
if pid <= 0:
    sys.exit(1)

try:
    os.kill(pid, 0)
except OSError:
    sys.exit(1)

db_real = os.path.realpath(os.path.expanduser(sys.argv[2]))
data_real = os.path.realpath(os.path.expanduser(sys.argv[3]))
venv_real = os.path.realpath(os.path.expanduser(sys.argv[4])) if sys.argv[4] else ""

argv = []
proc_cmdline = f"/proc/{pid}/cmdline"
if os.path.exists(proc_cmdline):
    try:
        with open(proc_cmdline, "rb") as fh:
            raw = fh.read()
        argv = [part.decode("utf-8", "replace") for part in raw.split(b"\x00") if part]
    except OSError:
        argv = []

if not argv:
    try:
        res = subprocess.run(["ps", "-p", str(pid), "-o", "command="], capture_output=True, text=True, timeout=2.0)
        if res.returncode == 0 and res.stdout.strip():
            cmd_line = res.stdout.strip()
            try:
                argv = shlex.split(cmd_line)
            except ValueError:
                argv = cmd_line.split()
    except Exception:
        argv = []

if not argv:
    sys.exit(1)

joined = " ".join(argv)
prog_base = os.path.basename(argv[0]).lower()
if prog_base in ("ssh", "sshd", "autossh"):
    sys.exit(1)

# Never mistake an eventmem-worker (run.py worker / eventmem-worker) for our daemon.
is_worker = False
if "eventmem-worker" in joined or "eventmem_core.worker" in joined:
    is_worker = True
for idx, tok in enumerate(argv):
    if os.path.basename(tok) == "run.py" and idx + 1 < len(argv) and argv[idx + 1] == "worker":
        is_worker = True
if is_worker:
    sys.exit(1)

is_daemon_entry = (
    "eventmem-daemon" in joined
    or "eventmem_core.daemon" in joined
    or any(os.path.basename(tok) == "run.py" for tok in argv) and "daemon" in argv
)
if not is_daemon_entry:
    sys.exit(1)

# Verify this daemon belongs to THIS data dir / db path.
def matches_target(candidate: str) -> bool:
    if not candidate:
        return False
    try:
        cand_real = os.path.realpath(os.path.expanduser(candidate))
    except OSError:
        return False
    if cand_real == db_real or cand_real == data_real:
        return True
    if venv_real and (cand_real == venv_real or cand_real.startswith(venv_real + os.sep)):
        return True
    if cand_real.startswith(data_real + os.sep):
        return True
    return False

owned = False
for idx, tok in enumerate(argv):
    if tok in ("--db", "--root") and idx + 1 < len(argv):
        if matches_target(argv[idx + 1]):
            owned = True
            break
    elif tok.startswith("--db="):
        if matches_target(tok.split("=", 1)[1]):
            owned = True
            break
    elif tok.startswith("--root="):
        if matches_target(tok.split("=", 1)[1]):
            owned = True
            break
    elif matches_target(tok):
        owned = True
        break

if not owned:
    # Check raw substrings as fallback if spaces or scripts wrapped paths
    if db_real in joined or sys.argv[2] in joined or data_real in joined or sys.argv[3] in joined:
        owned = True

sys.exit(0 if owned else 1)
PY
}

lock_holder_pid() {
  _py="$1"
  _lock_path="$2"
  "$_py" - "$_lock_path" <<'PY'
import os
import sys

lock_path = sys.argv[1]
if not os.path.exists(lock_path):
    sys.exit(1)
try:
    import fcntl
except ImportError:
    sys.exit(1)

fd = os.open(lock_path, os.O_RDONLY)
try:
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        # Lock is actively held.
        with open(lock_path, "r", encoding="utf-8", errors="replace") as fh:
            pid = fh.read().strip()
        if pid.isdigit():
            print(pid)
            sys.exit(0)
        sys.exit(2)
    else:
        fcntl.flock(fd, fcntl.LOCK_UN)
        sys.exit(1)
finally:
    os.close(fd)
PY
}

post_shutdown() {
  _py="$1"
  _url="$2"
  _token_path="$3"
  "$_py" - "$_url" "$_token_path" <<'PY'
import sys
import os
import urllib.request

url = sys.argv[1].rstrip("/") + "/api/shutdown"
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
    req = urllib.request.Request(url, data=b"", method="POST", headers=headers)
    with urllib.request.urlopen(req, timeout=3.0) as resp:
        sys.exit(0 if 200 <= resp.status < 300 else 1)
except Exception:
    sys.exit(1)
PY
}

wait_pid_exit() {
  _py="$1"
  _pid="$2"
  _tries="${3:-40}"
  "$_py" - "$_pid" "$_tries" <<'PY'
import os
import sys
import time

pid = int(sys.argv[1])
tries = int(sys.argv[2])
for _ in range(tries):
    try:
        os.kill(pid, 0)
    except OSError:
        sys.exit(0)
    time.sleep(0.25)
sys.exit(1)
PY
}

stop_owned_daemon() {
  _py="$1"
  _url="$2"
  _token_path="$3"
  _pid="$4"
  _pid_path="$5"
  _db_path="$6"
  _data_dir="$7"
  _venv_dir="$8"

  if [ -z "$_pid" ]; then
    return 0
  fi
  if ! is_owned_daemon_pid "$_py" "$_pid" "$_db_path" "$_data_dir" "$_venv_dir"; then
    say_err "refusing to stop process $_pid: local daemon ownership could not be proven"
    return 1
  fi

  _graceful=0
  if [ -n "$_url" ]; then
    if post_shutdown "$_py" "$_url" "$_token_path"; then
      if wait_pid_exit "$_py" "$_pid" 40; then
        _graceful=1
      fi
    fi
  fi

  if [ "$_graceful" = "0" ]; then
    if kill -0 "$_pid" >/dev/null 2>&1; then
      kill "$_pid" >/dev/null 2>&1 || true
      if ! wait_pid_exit "$_py" "$_pid" 20; then
        say_warn "owned daemon pid $_pid did not exit after SIGTERM"
        return 1
      fi
    fi
  fi

  if [ -f "$_pid_path" ]; then
    _file_pid=$(cat "$_pid_path" 2>/dev/null || true)
    if [ "$_file_pid" = "$_pid" ]; then
      rm -f "$_pid_path"
    fi
  fi
  return 0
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

systemd_unit_state() {
  _py="$1"
  _unit_path="$2"
  _data_dir="$3"
  _db_path="$4"
  _launcher_path="$5"
  if [ ! -e "$_unit_path" ]; then
    printf 'absent\n'
    return 0
  fi
  # A symlinked unit belongs to whoever manages that link: rewriting it (even only ExecStart)
  # would replace the link with a regular file. Treat it as custom and leave it alone.
  if [ -L "$_unit_path" ]; then
    printf 'custom\n'
    return 0
  fi
  if "$_py" - "$_unit_path" "$_data_dir" "$_db_path" "$_launcher_path" <<'PY'
import os
import sys

unit_path, data_dir, db_path, launcher_path = sys.argv[1:5]
try:
    text = open(unit_path, "r", encoding="utf-8", errors="replace").read()
except OSError:
    sys.exit(1)

data_real = os.path.realpath(os.path.expanduser(data_dir))
db_real = os.path.realpath(os.path.expanduser(db_path))
launcher_real = os.path.realpath(os.path.expanduser(launcher_path))

def matches_path(needle: str) -> bool:
    if not needle:
        return False
    return (
        needle in text
        or os.path.realpath(os.path.expanduser(needle)) in text
    )

has_marker = "# managed-by: eventmem-install.sh" in text
has_legacy = "Description=eventmem daemon" in text and "eventmem-daemon" in text
if has_marker or has_legacy:
    if (
        db_path in text
        or db_real in text
        or data_dir in text
        or data_real in text
        or launcher_path in text
        or launcher_real in text
    ):
        sys.exit(0)
sys.exit(1)
PY
  then
    printf 'owned\n'
  else
    printf 'custom\n'
  fi
}

# Installer-owned units written before this version omit --idle-timeout in ExecStart, so an
# inherited EVENTMEM_IDLE_TIMEOUT could silently turn the preserved service non-persistent.
# Append the explicit flag to ExecStart only; drop-ins, enable symlinks and every other line
# stay byte-identical. Custom units are never passed here.
ensure_owned_unit_idle_zero() {
  _py="$1"
  _unit_path="$2"
  "$_py" - "$_unit_path" <<'PY'
import os
import sys
import tempfile

unit_path = sys.argv[1]
try:
    with open(unit_path, "r", encoding="utf-8") as fh:
        lines = fh.read().splitlines(True)
except OSError:
    sys.exit(2)

exec_idx = [i for i, line in enumerate(lines) if line.startswith("ExecStart=")]
if len(exec_idx) != 1:
    sys.exit(2)
idx = exec_idx[0]
line = lines[idx].rstrip("\n")
if "--idle-timeout" in line:
    sys.exit(1)

new_line = line + " --idle-timeout 0\n"
tmp_fd, tmp_path = tempfile.mkstemp(dir=os.path.dirname(unit_path) or ".", prefix=".eventmem-unit-")
try:
    with os.fdopen(tmp_fd, "w", encoding="utf-8") as fh:
        fh.writelines(lines[:idx])
        fh.write(new_line)
        fh.writelines(lines[idx + 1:])
    os.chmod(tmp_path, os.stat(unit_path).st_mode & 0o7777)
    os.replace(tmp_path, unit_path)
except OSError:
    try:
        os.unlink(tmp_path)
    except OSError:
        pass
    sys.exit(2)
sys.exit(0)
PY
}

is_systemd_unit_enabled() {
  _systemd_dir="$1"
  if can_use_systemd_user; then
    if systemctl --user is-enabled --quiet eventmem-daemon.service >/dev/null 2>&1; then
      return 0
    fi
  fi
  [ -L "$_systemd_dir/default.target.wants/eventmem-daemon.service" ] || \
    [ -e "$_systemd_dir/default.target.wants/eventmem-daemon.service" ]
}

launchd_plist_state() {
  _py="$1"
  _plist_path="$2"
  _data_dir="$3"
  _db_path="$4"
  _launcher_path="$5"
  _daemon_cli="$6"
  if [ ! -e "$_plist_path" ]; then
    printf 'absent\n'
    return 0
  fi
  if "$_py" - "$_plist_path" "$_data_dir" "$_db_path" "$_launcher_path" "$_daemon_cli" <<'PY'
import os
import plistlib
import sys

plist_path, data_dir, db_path, launcher_path, daemon_cli = sys.argv[1:6]
try:
    with open(plist_path, "rb") as fh:
        data = plistlib.load(fh)
except Exception:
    sys.exit(1)

if not isinstance(data, dict) or data.get("Label") != "com.eventmem.daemon":
    sys.exit(1)

targets = {
    os.path.realpath(os.path.expanduser(p))
    for p in (data_dir, db_path, launcher_path, daemon_cli)
    if p
}
raw_targets = {p for p in (data_dir, db_path, launcher_path, daemon_cli) if p}

args = [str(x) for x in (data.get("ProgramArguments") or [])]
wd = str(data.get("WorkingDirectory") or "")
for candidate in args + ([wd] if wd else []):
    if candidate in raw_targets:
        sys.exit(0)
    try:
        if os.path.realpath(os.path.expanduser(candidate)) in targets:
            sys.exit(0)
    except OSError:
        pass
sys.exit(1)
PY
  then
    printf 'owned\n'
  else
    printf 'custom\n'
  fi
}

has_existing_launchd_registration() {
  _launch_agents_dir="$1"
  _plist_path="$2"
  if [ -e "$_plist_path" ]; then
    return 0
  fi
  if [ -d "$_launch_agents_dir" ]; then
    for _f in "$_launch_agents_dir"/*eventmem*.plist; do
      if [ -e "$_f" ]; then
        return 0
      fi
    done
  fi
  return 1
}

write_launchd_plist() {
  _py="$1"
  _plist_path="$2"
  _launcher_path="$3"
  _port="$4"
  _data_dir="$5"
  _log_path="$6"
  "$_py" - "$_plist_path" "$_launcher_path" "$_port" "$_data_dir" "$_log_path" <<'PY'
import os
import plistlib
import sys

plist_path, launcher_path, port, data_dir, log_path = sys.argv[1:6]
os.makedirs(os.path.dirname(plist_path), exist_ok=True)
payload = {
    "Label": "com.eventmem.daemon",
    "ProgramArguments": [
        launcher_path,
        "--host", "127.0.0.1",
        "--port", str(port),
        "--idle-timeout", "0",
    ],
    "RunAtLoad": True,
    "KeepAlive": {"SuccessfulExit": False},
    "WorkingDirectory": data_dir,
    "StandardOutPath": log_path,
    "StandardErrorPath": log_path,
}
with open(plist_path, "wb") as fh:
    plistlib.dump(payload, fh)
PY
}

generate_daemon_sh() {
  _launcher_path="$1"
  _home_dir="$2"
  _data_dir="$3"
  _db_path="$4"
  _cmd_prefix="$5"
  _port="$6"
  _use_token="$7"
  _token_path="$8"
  _log_path="$9"

  _token_arg=""
  if [ "$_use_token" = "1" ]; then
    _token_arg=" --token-file $(sh_quote "$_token_path")"
  fi

  {
    printf '#!/bin/sh\n'
    printf '# eventmem daemon launcher - generated by install.sh\n'
    printf 'set -eu\n'
    printf 'export HERMES_HOME=%s\n' "$(sh_quote "$_home_dir")"
    printf 'export EVENTMEM_ROOT=%s\n' "$(sh_quote "$_data_dir")"
    printf "export PYTHONIOENCODING='utf-8'\n"
    printf '_has_host=0\n'
    printf '_has_port=0\n'
    printf '_has_idle=0\n'
    printf 'for _arg in "$@"; do\n'
    printf '  case "$_arg" in\n'
    printf '    --host|--host=*) _has_host=1 ;;\n'
    printf '    --port|--port=*) _has_port=1 ;;\n'
    printf '    --idle-timeout|--idle-timeout=*) _has_idle=1 ;;\n'
    printf '  esac\n'
    printf 'done\n'
    printf 'if [ "$_has_idle" = "0" ]; then\n'
    printf '  set -- --idle-timeout 0 "$@"\n'
    printf 'fi\n'
    printf 'if [ "$_has_port" = "0" ]; then\n'
    printf '  set -- --port %s "$@"\n' "$_port"
    printf 'fi\n'
    printf 'if [ "$_has_host" = "0" ]; then\n'
    printf '  set -- --host 127.0.0.1 "$@"\n'
    printf 'fi\n'
    printf 'exec %s --root %s --db %s%s "$@" >> %s 2>&1\n' \
      "$_cmd_prefix" "$(sh_quote "$_data_dir")" "$(sh_quote "$_db_path")" "$_token_arg" "$(sh_quote "$_log_path")"
  } > "$_launcher_path"
  chmod 755 "$_launcher_path"
}

remove_autostart_registrations() {
  _py="$1"
  _data_dir="$2"
  _db_path="$3"
  _launcher_path="$4"
  _daemon_cli="$5"
  _systemd_dir="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
  _unit_path="$_systemd_dir/eventmem-daemon.service"
  _launch_agents_dir="$HOME/Library/LaunchAgents"
  _plist_path="$_launch_agents_dir/com.eventmem.daemon.plist"
  _removed_any=0
  _warned=0

  if [ -e "$_unit_path" ]; then
    _ustate=$(systemd_unit_state "$_py" "$_unit_path" "$_data_dir" "$_db_path" "$_launcher_path")
    if [ "$_ustate" = "owned" ]; then
      if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
        if ! systemctl --user disable --now eventmem-daemon.service >/dev/null 2>&1; then
          say_warn "could not disable eventmem-daemon.service via systemctl --user"
          _warned=1
        fi
      fi
      if rm -f "$_unit_path"; then
        _removed_any=1
        say_ok "removed $_unit_path"
      else
        say_warn "could not remove $_unit_path"
        _warned=1
      fi
      if command -v systemctl >/dev/null 2>&1 && systemctl --user show-environment >/dev/null 2>&1; then
        systemctl --user daemon-reload >/dev/null 2>&1 || true
      fi
    else
      say_warn "custom $_unit_path exists; leaving untouched"
      _warned=1
    fi
  fi

  if [ -e "$_plist_path" ]; then
    _pstate=$(launchd_plist_state "$_py" "$_plist_path" "$_data_dir" "$_db_path" "$_launcher_path" "$_daemon_cli")
    if [ "$_pstate" = "owned" ]; then
      if command -v launchctl >/dev/null 2>&1; then
        _uid=$(id -u)
        launchctl bootout "gui/$_uid" "$_plist_path" >/dev/null 2>&1 || \
          launchctl unload -w "$_plist_path" >/dev/null 2>&1 || true
      fi
      if rm -f "$_plist_path"; then
        _removed_any=1
        say_ok "removed $_plist_path"
      else
        say_warn "could not remove $_plist_path"
        _warned=1
      fi
    else
      say_warn "custom $_plist_path exists; leaving untouched"
      _warned=1
    fi
  fi

  if [ "$_removed_any" = "0" ] && [ "$_warned" = "0" ]; then
    say_ok "no installer-owned autostart registration found"
  fi
}

do_uninstall() {
  _home_dir="$1"
  _data_dir="$_home_dir/eventmem"
  _db_path="$_data_dir/events.db"
  _venv_dir="${EVENTMEM_VENV:-$_data_dir/venv}"
  _venv_py="$_venv_dir/bin/python"
  _daemon_cli="$_venv_dir/bin/eventmem-daemon"
  _pid_path="$_data_dir/daemon.pid"
  _launcher_path="$_data_dir/daemon.sh"
  _token_path="$_data_dir/daemon.token"
  _url="http://127.0.0.1:$PORT"

  _py=""
  if [ -x "$_venv_py" ]; then
    _py="$_venv_py"
  else
    _py=$(find_any_python || true)
  fi

  say_step "uninstalling eventmem daemon service/launcher"
  if [ -n "$_py" ]; then
    remove_autostart_registrations "$_py" "$_data_dir" "$_db_path" "$_launcher_path" "$_daemon_cli"
  else
    say_warn "python not found; skipping unit/plist ownership inspection"
  fi

  _stopped=0
  if [ -n "$_py" ]; then
    _probe_rc=0
    _probe_json=$(probe_health "$_py" "$_url" "$_token_path") || _probe_rc=$?
    if [ "$_probe_rc" = "0" ]; then
      _hdb=$(health_field "$_py" "$_probe_json" "db" || true)
      _hpid=$(health_field "$_py" "$_probe_json" "pid" || true)
      if [ -n "$_hdb" ] && [ -n "$_hpid" ] && same_path "$_py" "$_hdb" "$_db_path" && \
         is_owned_daemon_pid "$_py" "$_hpid" "$_db_path" "$_data_dir" "$_venv_dir"; then
        if stop_owned_daemon "$_py" "$_url" "$_token_path" "$_hpid" "$_pid_path" "$_db_path" "$_data_dir" "$_venv_dir"; then
          say_ok "stopped daemon (pid $_hpid)"
          _stopped=1
        fi
      else
        say_warn "service on $_url is not proven owned by $_db_path; leaving untouched"
      fi
    fi

    if [ "$_stopped" = "0" ] && [ -f "$_pid_path" ]; then
      _pid=$(cat "$_pid_path" 2>/dev/null || true)
      if [ -n "$_pid" ]; then
        if is_owned_daemon_pid "$_py" "$_pid" "$_db_path" "$_data_dir" "$_venv_dir"; then
          if stop_owned_daemon "$_py" "" "$_token_path" "$_pid" "$_pid_path" "$_db_path" "$_data_dir" "$_venv_dir"; then
            say_ok "stopped daemon (pid $_pid)"
            _stopped=1
          fi
        else
          say_warn "pid $_pid in $_pid_path is not an owned eventmem daemon; leaving untouched"
          rm -f "$_pid_path"
        fi
      fi
    fi

    if [ "$_stopped" = "0" ]; then
      _lock_rc=0
      _lock_pid=$(lock_holder_pid "$_py" "$_db_path.daemon.lock") || _lock_rc=$?
      if [ "$_lock_rc" = "0" ] && [ -n "$_lock_pid" ]; then
        if is_owned_daemon_pid "$_py" "$_lock_pid" "$_db_path" "$_data_dir" "$_venv_dir"; then
          if stop_owned_daemon "$_py" "" "$_token_path" "$_lock_pid" "$_pid_path" "$_db_path" "$_data_dir" "$_venv_dir"; then
            say_ok "stopped daemon (pid $_lock_pid)"
            _stopped=1
          fi
        else
          say_warn "pid $_lock_pid holding $_db_path.daemon.lock is not an owned eventmem daemon; leaving untouched"
        fi
      fi
    fi
  fi

  if [ -f "$_pid_path" ]; then
    rm -f "$_pid_path"
  fi
  if [ -f "$_launcher_path" ]; then
    rm -f "$_launcher_path"
    say_ok "removed $_launcher_path"
  fi
  say_ok "registrations removed; data kept in $_data_dir"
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
LAUNCH_AGENTS_DIR="$HOME/Library/LaunchAgents"
PLIST_PATH="$LAUNCH_AGENTS_DIR/com.eventmem.daemon.plist"
OS_NAME=$(uname -s 2>/dev/null || printf 'Unknown')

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
if [ "$REQUIRE_TOKEN" = "1" ] || [ "$ROTATE_TOKEN" = "1" ] || [ -f "$TOKEN_PATH" ]; then
  USE_TOKEN="1"
  if [ "$ROTATE_TOKEN" = "1" ] || [ ! -f "$TOKEN_PATH" ]; then
    (
      umask 077
      "$BASE_PY" - "$TOKEN_PATH" <<'PY'
import secrets
import sys
with open(sys.argv[1], "w", encoding="ascii") as fh:
    fh.write(secrets.token_hex(32))
PY
    )
    if [ "$ROTATE_TOKEN" = "1" ]; then
      say_ok "rotated API token at $TOKEN_PATH"
    else
      say_ok "generated API token at $TOKEN_PATH"
    fi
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

if [ -x "$DAEMON_CLI" ]; then
  LAUNCHER_CMD_PREFIX="$(sh_quote "$DAEMON_CLI")"
else
  LAUNCHER_CMD_PREFIX="$(sh_quote "$VENV_PY") -m eventmem_core.daemon"
fi

# Always generate $DATA_DIR/daemon.sh with default --idle-timeout 0 for old launch paths.
generate_daemon_sh "$LAUNCHER_PATH" "$HOME_DIR" "$DATA_DIR" "$DB_PATH" \
  "$LAUNCHER_CMD_PREFIX" "$PORT" "$USE_TOKEN" "$TOKEN_PATH" "$LOG_PATH"
say_ok "generated launcher: $LAUNCHER_PATH"

if [ "$AUTOSTART_MODE" = "no-autostart" ]; then
  say_step "removing installer-owned boot autostart registrations"
  remove_autostart_registrations "$VENV_PY" "$DATA_DIR" "$DB_PATH" "$LAUNCHER_PATH" "$DAEMON_CLI"
fi

SERVICE_KIND="none"
EFFECTIVE_IDLE_TIMEOUT="$DEFAULT_IDLE_TIMEOUT"

if [ "$NO_SERVICE" = "1" ]; then
  if [ "$AUTOSTART_MODE" = "autostart" ]; then
    say_warn "--autostart requested with --no-service; boot autostart registration was not applied"
  fi
else
  PROBE_RC="0"
  PROBE_JSON=$(probe_health "$VENV_PY" "$URL" "$TOKEN_PATH") || PROBE_RC=$?
  OWNED_PID=""

  if [ "$PROBE_RC" = "2" ]; then
    say_err "another service is already listening on $URL"
    exit 1
  elif [ "$PROBE_RC" = "0" ]; then
    HEALTH_DB=$(health_field "$VENV_PY" "$PROBE_JSON" "db" || true)
    HEALTH_PID=$(health_field "$VENV_PY" "$PROBE_JSON" "pid" || true)
    if [ -z "$HEALTH_DB" ]; then
      say_err "another eventmem daemon (or authenticated tunnel) answers on $URL; ownership cannot be verified"
      exit 1
    fi
    if ! same_path "$VENV_PY" "$HEALTH_DB" "$DB_PATH"; then
      say_warn "another eventmem daemon or tunnel already answers on $URL"
      say_warn "  its db: $HEALTH_DB"
      say_warn "  ours:   $DB_PATH"
      say_err "nothing changed; stop that daemon/tunnel or choose another --port"
      exit 1
    fi
    if [ -z "$HEALTH_PID" ] || ! is_owned_daemon_pid "$VENV_PY" "$HEALTH_PID" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
      say_err "process answering on $URL could not be proven as a local owned eventmem daemon (e.g. SSH tunnel or external process); refusing to displace"
      exit 1
    fi
    OWNED_PID="$HEALTH_PID"
  else
    # Nothing answers on $URL; check if an owned or foreign daemon holds the DB lock.
    LOCK_RC="0"
    LOCK_PID=$(lock_holder_pid "$VENV_PY" "$DB_PATH.daemon.lock") || LOCK_RC=$?
    if [ "$LOCK_RC" = "0" ]; then
      if is_owned_daemon_pid "$VENV_PY" "$LOCK_PID" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
        OWNED_PID="$LOCK_PID"
      else
        say_err "another process (pid $LOCK_PID) holds $DB_PATH.daemon.lock and ownership could not be proven; refusing to displace"
        exit 1
      fi
    elif [ "$LOCK_RC" = "2" ]; then
      say_err "$DB_PATH.daemon.lock is held by an unknown process; refusing to displace"
      exit 1
    fi
  fi

  # Determine target lifecycle mode.
  WANT_SYSTEMD="0"
  WANT_LAUNCHD="0"
  PRESERVED_REGISTRATION="0"

  if [ "$AUTOSTART_MODE" = "autostart" ]; then
    EFFECTIVE_IDLE_TIMEOUT="0"
    if [ "$OS_NAME" = "Linux" ]; then
      WANT_SYSTEMD="1"
    elif [ "$OS_NAME" = "Darwin" ]; then
      WANT_LAUNCHD="1"
    else
      say_warn "boot autostart is unsupported on $OS_NAME; running detached daemon with --idle-timeout 0"
    fi
  elif [ "$AUTOSTART_MODE" = "default" ]; then
    if [ "$OS_NAME" = "Linux" ] && is_systemd_unit_enabled "$SYSTEMD_USER_DIR"; then
      PRESERVED_REGISTRATION="1"
      EFFECTIVE_IDLE_TIMEOUT="0"
      WANT_SYSTEMD="1"
    elif [ "$OS_NAME" = "Darwin" ] && has_existing_launchd_registration "$LAUNCH_AGENTS_DIR" "$PLIST_PATH"; then
      PRESERVED_REGISTRATION="1"
      EFFECTIVE_IDLE_TIMEOUT="0"
      WANT_LAUNCHD="1"
    fi
  fi

  if [ "$WANT_SYSTEMD" = "1" ]; then
    UNIT_STATE=$(systemd_unit_state "$VENV_PY" "$UNIT_PATH" "$DATA_DIR" "$DB_PATH" "$LAUNCHER_PATH")
    if [ "$PRESERVED_REGISTRATION" = "1" ]; then
      say_step "preserving existing enabled systemd --user service (eventmem-daemon.service)"
      if [ "$UNIT_STATE" = "custom" ]; then
        say_ok "custom eventmem-daemon.service preserved untouched"
        if can_use_systemd_user; then
          _custom_started="0"
          if ! systemctl --user is-active --quiet eventmem-daemon.service >/dev/null 2>&1; then
            # An enabled custom unit wins over the installer launcher: start it as-is
            # instead of spawning a second detached daemon on the same port.
            if [ -n "$OWNED_PID" ]; then
              if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
                exit 1
              fi
              OWNED_PID=""
            fi
            _custom_started="1"
            systemctl --user start eventmem-daemon.service >/dev/null 2>&1 || true
          fi
          if systemctl --user is-active --quiet eventmem-daemon.service >/dev/null 2>&1; then
            if [ "$_custom_started" = "1" ] && ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
              say_warn "custom eventmem-daemon.service started but did not answer on $URL; falling back to detached launcher"
            else
              SERVICE_KIND="systemd"
              say_ok "custom systemd --user unit active: eventmem-daemon.service on $URL"
            fi
          fi
        fi
      elif can_use_systemd_user; then
        SERVICE_KIND="systemd"
        _unit_rc=0
        ensure_owned_unit_idle_zero "$VENV_PY" "$UNIT_PATH" || _unit_rc=$?
        if [ "$_unit_rc" = "0" ]; then
          say_ok "pinned --idle-timeout 0 in preserved eventmem-daemon.service"
          systemctl --user daemon-reload >/dev/null 2>&1 || true
        elif [ "$_unit_rc" = "2" ]; then
          say_warn "could not read a single ExecStart= in $UNIT_PATH; leaving the unit unchanged"
        fi
        if systemctl --user is-active --quiet eventmem-daemon.service >/dev/null 2>&1; then
          # systemd owns this process; let it restart its unit instead of racing it over HTTP.
          if ! systemctl --user restart eventmem-daemon.service; then
            say_warn "could not restart preserved eventmem-daemon.service"
          fi
        else
          if [ -n "$OWNED_PID" ]; then
            if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
              exit 1
            fi
          fi
          if ! systemctl --user start eventmem-daemon.service; then
            say_warn "could not start preserved eventmem-daemon.service"
          fi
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
        say_warn "systemd --user session unavailable; preserved $UNIT_PATH and falling back to detached launcher"
      fi
    else
      # Explicit --autostart on Linux
      if ! can_use_systemd_user; then
        say_warn "systemd --user is unavailable; boot autostart could not be registered"
      elif [ "$UNIT_STATE" = "custom" ]; then
        say_warn "custom $UNIT_PATH exists; refusing to overwrite custom registration"
      else
        SERVICE_KIND="systemd"
        # An active unit is systemd's to restart; only a detached daemon needs stopping.
        if [ -n "$OWNED_PID" ] && ! systemctl --user is-active --quiet eventmem-daemon.service >/dev/null 2>&1; then
          if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
            exit 1
          fi
          OWNED_PID=""
        fi
        say_step "configuring systemd --user service (eventmem-daemon.service)"
        mkdir -p "$SYSTEMD_USER_DIR"

        if [ -x "$DAEMON_CLI" ]; then
          EXEC_LINE="$(systemd_quote_exec "$DAEMON_CLI")"
        else
          EXEC_LINE="$(systemd_quote_exec "$VENV_PY") -m eventmem_core.daemon"
        fi
        EXEC_LINE="$EXEC_LINE --root $(systemd_quote_exec "$DATA_DIR") --db $(systemd_quote_exec "$DB_PATH") --host 127.0.0.1 --port $PORT --idle-timeout 0"
        if [ "$USE_TOKEN" = "1" ]; then
          EXEC_LINE="$EXEC_LINE --token-file $(systemd_quote_exec "$TOKEN_PATH")"
        fi

        {
          printf '# managed-by: eventmem-install.sh\n'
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

        if ! systemctl --user daemon-reload || \
           ! systemctl --user enable eventmem-daemon.service; then
          say_warn "failed to enable eventmem-daemon.service via systemctl --user"
          SERVICE_KIND="none"
        else
          if systemctl --user is-active --quiet eventmem-daemon.service >/dev/null 2>&1; then
            systemctl --user restart eventmem-daemon.service || { say_warn "failed to restart eventmem-daemon.service"; SERVICE_KIND="none"; }
          else
            systemctl --user start eventmem-daemon.service || { say_warn "failed to start eventmem-daemon.service"; SERVICE_KIND="none"; }
          fi
          if [ "$SERVICE_KIND" = "systemd" ]; then
            if ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
              say_err "eventmem-daemon.service did not answer on $URL within 30 s"
              if command -v journalctl >/dev/null 2>&1; then
                journalctl --user -u eventmem-daemon.service -n 20 --no-pager >&2 || true
              fi
              exit 1
            fi
            say_ok "systemd --user unit active: eventmem-daemon.service on $URL"
          fi
        fi
      fi
    fi
  elif [ "$WANT_LAUNCHD" = "1" ]; then
    PLIST_STATE=$(launchd_plist_state "$VENV_PY" "$PLIST_PATH" "$DATA_DIR" "$DB_PATH" "$LAUNCHER_PATH" "$DAEMON_CLI")
    if [ "$PRESERVED_REGISTRATION" = "1" ]; then
      say_step "preserving existing macOS LaunchAgent registration"
      if [ "$PLIST_STATE" = "owned" ] && command -v launchctl >/dev/null 2>&1; then
        _uid=$(id -u)
        if [ -n "$OWNED_PID" ]; then
          if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
            exit 1
          fi
        fi
        launchctl bootout "gui/$_uid" "$PLIST_PATH" >/dev/null 2>&1 || \
          launchctl unload -w "$PLIST_PATH" >/dev/null 2>&1 || true
        if launchctl bootstrap "gui/$_uid" "$PLIST_PATH" >/dev/null 2>&1 || \
           launchctl load -w "$PLIST_PATH" >/dev/null 2>&1; then
          if wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
            SERVICE_KIND="launchd"
            say_ok "LaunchAgent active: $PLIST_PATH on $URL"
          else
            say_warn "LaunchAgent did not answer on $URL within 30 s"
          fi
        else
          say_warn "could not reload preserved LaunchAgent via launchctl"
        fi
      else
        say_ok "existing LaunchAgent preserved untouched"
        if [ -n "$OWNED_PID" ]; then
          SERVICE_KIND="launchd"
          say_ok "owned daemon already active on $URL"
        fi
      fi
    else
      # Explicit --autostart on macOS
      if [ "$PLIST_STATE" = "custom" ]; then
        say_warn "custom $PLIST_PATH exists; refusing to overwrite custom registration"
      else
        if [ -n "$OWNED_PID" ]; then
          if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
            exit 1
          fi
          OWNED_PID=""
        fi
        say_step "configuring macOS LaunchAgent ($PLIST_PATH)"
        write_launchd_plist "$VENV_PY" "$PLIST_PATH" "$LAUNCHER_PATH" "$PORT" "$DATA_DIR" "$LOG_PATH"
        if command -v launchctl >/dev/null 2>&1; then
          _uid=$(id -u)
          launchctl bootout "gui/$_uid" "$PLIST_PATH" >/dev/null 2>&1 || \
            launchctl unload -w "$PLIST_PATH" >/dev/null 2>&1 || true
          if launchctl bootstrap "gui/$_uid" "$PLIST_PATH" >/dev/null 2>&1 || \
             launchctl load -w "$PLIST_PATH" >/dev/null 2>&1; then
            if ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
              say_err "LaunchAgent did not answer on $URL within 30 s; check $LOG_PATH"
              if [ -f "$LOG_PATH" ]; then
                tail -n 15 "$LOG_PATH" >&2 || true
              fi
              exit 1
            fi
            SERVICE_KIND="launchd"
            say_ok "LaunchAgent active: $PLIST_PATH on $URL"
          else
            say_warn "could not load LaunchAgent $PLIST_PATH via launchctl; boot autostart may not be active"
          fi
        else
          say_warn "launchctl not found; LaunchAgent plist written at $PLIST_PATH but could not be loaded"
        fi
      fi
    fi
  fi

  # Detached launcher fallback/default path if systemd/launchd did not take over.
  if [ "$SERVICE_KIND" = "none" ]; then
    if [ -n "$OWNED_PID" ]; then
      if [ "$PRESERVED_REGISTRATION" = "1" ]; then
        # Custom registration is active and owns the running daemon; do not displace it.
        SERVICE_KIND="launcher"
        say_ok "owned daemon already running on $URL"
      else
        say_step "restarting owned daemon via $LAUNCHER_PATH (--idle-timeout $EFFECTIVE_IDLE_TIMEOUT)"
        if ! stop_owned_daemon "$VENV_PY" "$URL" "$TOKEN_PATH" "$OWNED_PID" "$PID_PATH" "$DB_PATH" "$DATA_DIR" "$VENV_DIR"; then
          exit 1
        fi
        OWNED_PID=""
      fi
    fi

    if [ "$SERVICE_KIND" = "none" ]; then
      SERVICE_KIND="launcher"
      say_step "starting detached background daemon (--idle-timeout $EFFECTIVE_IDLE_TIMEOUT)"
      nohup "$LAUNCHER_PATH" --host 127.0.0.1 --port "$PORT" --idle-timeout "$EFFECTIVE_IDLE_TIMEOUT" </dev/null >/dev/null 2>&1 &
      printf '%s\n' "$!" > "$PID_PATH"
      if ! wait_for_health "$VENV_PY" "$URL" "$TOKEN_PATH"; then
        say_err "daemon did not answer on $URL within 30 s; check $LOG_PATH"
        if [ -f "$LOG_PATH" ]; then
          tail -n 15 "$LOG_PATH" >&2 || true
        fi
        exit 1
      fi
      say_ok "background daemon running on $URL (launcher: $LAUNCHER_PATH, idle-timeout: ${EFFECTIVE_IDLE_TIMEOUT}s)"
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
elif [ "$SERVICE_KIND" = "launchd" ]; then
  printf '  service: launchctl print gui/%s/com.eventmem.daemon\n' "$(id -u)"
  printf '  plist:   %s\n' "$PLIST_PATH"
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
