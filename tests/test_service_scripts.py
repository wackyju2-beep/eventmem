#!/usr/bin/env python3
"""Isolated tests for root install.sh and install.ps1 service/bootstrap scripts.

Run directly:  python3 tests/test_service_scripts.py

All runs use temporary directories, mocked git/systemd/pip shims, and ephemeral ports.
Nothing touches the user's real $HOME, $HERMES_HOME, or running services.
"""

from __future__ import annotations

import base64
import json
import os
import plistlib
import re
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import textwrap
import threading
import traceback
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import SkipTest

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
CASES: list = []


def case(fn):
    CASES.append(fn)
    return fn


def check(cond: bool, msg: str) -> None:
    if not cond:
        raise AssertionError(msg)


def check_eq(got, want, msg: str) -> None:
    if got != want:
        raise AssertionError(f"{msg}: got {got!r}, want {want!r}")


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def ps_lit(value) -> str:
    """Return a PowerShell single-quoted literal.

    PowerShell single-quoted strings do not process backslash escapes, so Windows paths must
    be embedded verbatim (only ' is doubled).  Python repr() is wrong here: it doubles every
    backslash and the PowerShell side never unescapes it.
    """
    return "'" + str(value).replace("'", "''") + "'"


def make_executable(path: Path, content: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8", newline="\n")
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


def create_source_repo(root: Path, *, marker: str = "v1") -> Path:
    """Create a minimal git-committed eventmem repo copy for offline bootstrap tests."""
    repo = root / "upstream-repo"
    repo.mkdir(parents=True, exist_ok=True)
    shutil.copy2(REPO / "install.sh", repo / "install.sh")
    shutil.copy2(REPO / "install.ps1", repo / "install.ps1")
    (repo / "core" / "eventmem_core").mkdir(parents=True, exist_ok=True)
    shutil.copytree(REPO / "core" / "eventmem_core", repo / "core" / "eventmem_core", dirs_exist_ok=True)
    shutil.copy2(REPO / "core" / "pyproject.toml", repo / "core" / "pyproject.toml")
    shutil.copytree(REPO / "adapters" / "hermes", repo / "adapters" / "hermes", dirs_exist_ok=True)
    (repo / "tools").mkdir(parents=True, exist_ok=True)
    shutil.copy2(REPO / "tools" / "selfcheck.py", repo / "tools" / "selfcheck.py")
    (repo / "MARKER.txt").write_text(marker + "\n", encoding="utf-8")

    env = os.environ.copy()
    env.update({
        "GIT_AUTHOR_NAME": "Test",
        "GIT_AUTHOR_EMAIL": "test@example.invalid",
        "GIT_COMMITTER_NAME": "Test",
        "GIT_COMMITTER_EMAIL": "test@example.invalid",
    })
    subprocess.run(["git", "init"], cwd=repo, env=env, check=True, capture_output=True)
    subprocess.run(["git", "add", "."], cwd=repo, env=env, check=True, capture_output=True)
    subprocess.run(["git", "commit", "-m", f"init {marker}"], cwd=repo, env=env, check=True, capture_output=True)
    return repo


def install_fake_python_with_pip_shim(bin_dir: Path, pip_log: Path) -> Path:
    """Create a Python wrapper that creates a real venv + offline pip shim."""
    wrapper = bin_dir / "python3"
    real_py = sys.executable
    pip_main = (
        "import os\n"
        "import stat\n"
        "import sys\n"
        "from pathlib import Path\n\n"
        f"with open({str(pip_log)!r}, 'a', encoding='utf-8') as fh:\n"
        "    fh.write(' '.join(sys.argv[1:]) + '\\n')\n\n"
        "args = sys.argv[1:]\n"
        "for idx, arg in enumerate(args):\n"
        "    if arg == '-e' and idx + 1 < len(args):\n"
        "        spec = args[idx + 1]\n"
        "        core_dir = spec.split('[', 1)[0]\n"
        "        venv_root = Path(sys.prefix)\n"
        "        site_dir = Path(__file__).resolve().parent.parent\n"
        "        (site_dir / 'eventmem_core.pth').write_text(core_dir + '\\n', encoding='utf-8')\n"
        "        cli = venv_root / 'bin' / 'eventmem-daemon'\n"
        "        cli.write_text(\n"
        "            '#!/bin/sh\\n'\n"
        "            f'exec \"{sys.executable}\" -c \"import sys; from eventmem_core.daemon import main; sys.exit(main())\" \"$@\"\\n',\n"
        "            encoding='utf-8',\n"
        "        )\n"
        "        cli.chmod(cli.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)\n"
    )
    make_executable(wrapper, textwrap.dedent(f"""\
        #!{real_py}
        import os
        import subprocess
        import sys
        from pathlib import Path

        REAL_PY = {real_py!r}
        PIP_MAIN = {pip_main!r}

        if len(sys.argv) >= 3 and sys.argv[1] == "-m" and sys.argv[2] == "venv":
            target = Path(sys.argv[3])
            rc = subprocess.call([REAL_PY, "-m", "venv", "--without-pip", str(target)])
            if rc != 0:
                sys.exit(rc)
            site_dirs = list((target / "lib").glob("python*/site-packages"))
            if not site_dirs:
                site_dirs = [target / "Lib" / "site-packages"]
            pip_dir = site_dirs[0] / "pip"
            pip_dir.mkdir(parents=True, exist_ok=True)
            (pip_dir / "__init__.py").write_text("", encoding="utf-8")
            (pip_dir / "__main__.py").write_text(PIP_MAIN, encoding="utf-8")
            sys.exit(0)

        os.execv(REAL_PY, [REAL_PY] + sys.argv[1:])
    """))
    return wrapper


def isolated_env(home_dir: Path, *, path_prefix: Path | None = None) -> dict[str, str]:
    env = {
        "HOME": str(home_dir),
        "PATH": f"{path_prefix}:{os.environ.get('PATH', '')}" if path_prefix else os.environ.get("PATH", ""),
        "TERM": "dumb",
        "LC_ALL": "C.UTF-8",
    }
    return env


@case
def test_install_sh_posix_syntax_and_no_bashisms():
    sh_bin = shutil.which("sh")
    check(sh_bin is not None, "sh must exist")
    res = subprocess.run([sh_bin, "-n", str(REPO / "install.sh")], capture_output=True, text=True)
    check_eq(res.returncode, 0, f"sh -n failed: {res.stderr}")

    dash_bin = shutil.which("dash")
    if dash_bin:
        res_dash = subprocess.run([dash_bin, "-n", str(REPO / "install.sh")], capture_output=True, text=True)
        check_eq(res_dash.returncode, 0, f"dash -n failed: {res_dash.stderr}")

    bash_bin = shutil.which("bash")
    if bash_bin:
        res_bash = subprocess.run([bash_bin, "-n", str(REPO / "install.sh")], capture_output=True, text=True)
        check_eq(res_bash.returncode, 0, f"bash -n failed: {res_bash.stderr}")

    text = (REPO / "install.sh").read_text(encoding="utf-8")
    check(text.startswith("#!/bin/sh\n"), "install.sh must use #!/bin/sh")
    check("BASH_SOURCE" not in text, "install.sh must not use BASH_SOURCE")
    check("set -o pipefail" not in text, "install.sh must not use bash-only pipefail")
    check("[[" not in text, "install.sh must not use bash [[ ... ]]")


@case
def test_install_scripts_static_contract():
    sh_text = (REPO / "install.sh").read_text(encoding="utf-8")
    ps1_text = (REPO / "install.ps1").read_text(encoding="utf-8")

    for needle in (
        "EVENTMEM_APP_DIR",
        ".local/share/eventmem",
        "pull --ff-only",
        "status --porcelain",
        "core[vector]",
        "pyyaml",
        "eventmem-daemon",
        "eventmem-daemon.service",
        "--host 127.0.0.1",
        "9123",
        "tools/selfcheck.py",
        "--links-only",
        "--autostart",
        "--no-autostart",
        "--idle-timeout",
        "/api/shutdown",
        "LaunchAgents",
        "Service URL:",
        "ggml-org/lev-GGUF",
        "Custom model",
    ):
        check(needle in sh_text, f"install.sh missing {needle!r}")

    for needle in (
        "EVENTMEM_APP_DIR",
        ".hermes\\eventmem\\app",
        "pull",
        "--ff-only",
        "status",
        "--porcelain",
        "--host 127.0.0.1",
        "-Autostart",
        "-NoAutostart",
        "--idle-timeout",
        "/api/shutdown",
        "CreateNoWindow",
        "Service URL: $Url",
        "ggml-org/lev-GGUF",
        "Custom model",
    ):
        check(needle in ps1_text, f"install.ps1 missing {needle!r}")

    check("0.0.0.0" not in ps1_text, "install.ps1 must never mention 0.0.0.0")
    check("0.0.0.0" not in sh_text, "install.sh must never mention 0.0.0.0")
    check(" ? " not in ps1_text, "install.ps1 must stay compatible with PowerShell 5.1 (no ternary ? :)")


@case
def test_install_sh_links_only_with_spaces_and_backup():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-links-"))
    try:
        home_dir = root / "user home"
        hermes_dir = root / "hermes home with spaces"
        home_dir.mkdir(parents=True)
        old_dir = hermes_dir / "plugins" / "eventmem-graph"
        old_dir.mkdir(parents=True)
        (old_dir / "stale.txt").write_text("old", encoding="utf-8")

        env = isolated_env(home_dir)
        env["HERMES_HOME"] = str(hermes_dir)

        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--links-only"],
            cwd=root,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check("Hermes integration" in res.stdout, "prints Hermes integration steps")

        expected_links = {
            hermes_dir / "plugins" / "eventmem": REPO / "adapters" / "hermes" / "eventmem",
            hermes_dir / "plugins" / "eventmem-graph": REPO / "adapters" / "hermes" / "eventmem-graph",
            hermes_dir / "desktop-plugins" / "eventmem-graph": REPO / "adapters" / "hermes" / "desktop-plugins" / "eventmem-graph",
            hermes_dir / "plugins" / "eventmem-gui": REPO / "adapters" / "hermes" / "eventmem-gui",
            hermes_dir / "desktop-plugins" / "eventmem-gui": REPO / "adapters" / "hermes" / "desktop-plugins" / "eventmem-gui",
        }
        for link_path, target in expected_links.items():
            check(link_path.is_symlink(), f"expected symlink at {link_path}")
            check_eq(link_path.resolve(), target.resolve(), f"symlink target for {link_path}")

        backups = list((hermes_dir / "plugin-backups").glob("plugins-eventmem-graph.bak-*"))
        check(len(backups) == 1 and (backups[0] / "stale.txt").exists(), "old dir moved outside scan root")
    finally:
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_bootstrap_clone_ff_and_dirty_safety():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-boot-"))
    try:
        upstream = create_source_repo(root, marker="v1")
        home_dir = root / "user home"
        home_dir.mkdir()
        app_dir = root / "app target dir" / "eventmem"
        hermes_dir = root / "hermes target"
        outside_cwd = root / "outside cwd"
        outside_cwd.mkdir()

        env = isolated_env(home_dir)
        env["EVENTMEM_REPO_URL"] = str(upstream)
        env["EVENTMEM_APP_DIR"] = str(app_dir)
        env["HERMES_HOME"] = str(hermes_dir)
        script_body = (REPO / "install.sh").read_text(encoding="utf-8")

        # 1. Piped execution outside repo clones app_dir and executes --links-only.
        res1 = subprocess.run(
            ["sh", "-s", "--", "--links-only"],
            input=script_body,
            cwd=outside_cwd,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check((app_dir / "MARKER.txt").read_text(encoding="utf-8").strip() == "v1", "cloned v1")
        check((hermes_dir / "plugins" / "eventmem").is_symlink(), "executed real installer logic")
        check((hermes_dir / "plugins" / "eventmem").resolve() == (app_dir / "adapters" / "hermes" / "eventmem").resolve(),
              "symlink points to cloned app_dir")
        check("cloning eventmem" in res1.stdout, "reported cloning")

        # 2. Upstream advances to v2; clean checkout fast-forwards.
        (upstream / "MARKER.txt").write_text("v2\n", encoding="utf-8")
        git_env = os.environ.copy()
        git_env.update({
            "GIT_AUTHOR_NAME": "Test",
            "GIT_AUTHOR_EMAIL": "test@example.invalid",
            "GIT_COMMITTER_NAME": "Test",
            "GIT_COMMITTER_EMAIL": "test@example.invalid",
        })
        subprocess.run(["git", "add", "MARKER.txt"], cwd=upstream, env=git_env, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "v2"], cwd=upstream, env=git_env, check=True, capture_output=True)

        res2 = subprocess.run(
            ["sh", "-s", "--", "--links-only"],
            input=script_body,
            cwd=outside_cwd,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check((app_dir / "MARKER.txt").read_text(encoding="utf-8").strip() == "v2", "fast-forwarded to v2")
        check("fast-forward" in res2.stdout, "reported fast-forward update")

        # 3. Upstream advances to v3 while app_dir is dirty; dirty checkout is preserved.
        (upstream / "MARKER.txt").write_text("v3\n", encoding="utf-8")
        subprocess.run(["git", "add", "MARKER.txt"], cwd=upstream, env=git_env, check=True, capture_output=True)
        subprocess.run(["git", "commit", "-m", "v3"], cwd=upstream, env=git_env, check=True, capture_output=True)

        (app_dir / "MARKER.txt").write_text("local-dirty\n", encoding="utf-8")
        (app_dir / "untracked.txt").write_text("keep-me\n", encoding="utf-8")

        res3 = subprocess.run(
            ["sh", "-s", "--", "--links-only"],
            input=script_body,
            cwd=outside_cwd,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check((app_dir / "MARKER.txt").read_text(encoding="utf-8").strip() == "local-dirty", "dirty edit preserved")
        check((app_dir / "untracked.txt").read_text(encoding="utf-8").strip() == "keep-me", "untracked file preserved")
        check("dirty checkout" in res3.stderr, "warned about dirty checkout")

        # 4. Non-git non-empty app_dir is refused without overwriting.
        bad_dir = root / "non git dir"
        bad_dir.mkdir()
        (bad_dir / "important.txt").write_text("do not delete", encoding="utf-8")
        env_bad = dict(env, EVENTMEM_APP_DIR=str(bad_dir))
        res4 = subprocess.run(
            ["sh", "-s", "--", "--links-only"],
            input=script_body,
            cwd=outside_cwd,
            env=env_bad,
            capture_output=True,
            text=True,
        )
        check(res4.returncode != 0, "refused non-git non-empty directory")
        check((bad_dir / "important.txt").read_text(encoding="utf-8") == "do not delete", "did not overwrite non-git dir")
    finally:
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_requires_python_311():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-py-"))
    try:
        home_dir = root / "home"
        home_dir.mkdir()
        old_py = root / "old_python"
        make_executable(old_py, "#!/bin/sh\nexit 1\n")

        env = isolated_env(home_dir)
        env["EVENTMEM_PYTHON"] = str(old_py)
        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--no-service"],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check(res.returncode != 0, "fails when EVENTMEM_PYTHON < 3.11")
        check("3.11" in res.stderr, "mentions Python 3.11+ requirement")
    finally:
        shutil.rmtree(root, ignore_errors=True)


def fetch_health(port: int, token: str = "") -> dict:
    req = urllib.request.Request(f"http://127.0.0.1:{port}/api/health")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=2.0) as resp:
        return json.loads(resp.read().decode("utf-8"))


def make_mock_systemctl(bin_dir: Path, unit_file: Path, daemon_pid_file: Path,
                        enabled_file: Path, sys_log: Path, *,
                        fail_show_env: bool = False,
                        fail_enable: bool = False) -> None:
    make_executable(bin_dir / "systemctl", textwrap.dedent(f"""\
        #!{sys.executable}
        import os
        import shlex
        import signal
        import subprocess
        import sys
        from pathlib import Path

        LOG = Path({str(sys_log)!r})
        UNIT = Path({str(unit_file)!r})
        PID_FILE = Path({str(daemon_pid_file)!r})
        ENABLED_FILE = Path({str(enabled_file)!r})
        FAIL_SHOW_ENV = {fail_show_env!r}
        FAIL_ENABLE = {fail_enable!r}

        args = sys.argv[1:]
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(" ".join(args) + "\\n")

        if "--user" not in args:
            sys.exit(1)
        rest = [a for a in args if a not in ("--user", "--quiet")]
        if not rest:
            sys.exit(0)
        cmd = rest[0]
        if cmd == "show-environment":
            sys.exit(1 if FAIL_SHOW_ENV else 0)
        if cmd == "daemon-reload":
            sys.exit(0)
        if cmd == "enable":
            if FAIL_ENABLE:
                sys.exit(1)
            ENABLED_FILE.parent.mkdir(parents=True, exist_ok=True)
            ENABLED_FILE.write_text("enabled\\n", encoding="utf-8")
            sys.exit(0)
        if cmd == "is-enabled":
            sys.exit(0 if (ENABLED_FILE.exists() and UNIT.exists()) else 1)
        if cmd == "is-active":
            if PID_FILE.exists():
                try:
                    os.kill(int(PID_FILE.read_text().strip()), 0)
                    sys.exit(0)
                except OSError:
                    pass
            sys.exit(3)
        if cmd in ("start", "restart"):
            if PID_FILE.exists():
                try:
                    os.kill(int(PID_FILE.read_text().strip()), signal.SIGTERM)
                except OSError:
                    pass
            text = UNIT.read_text(encoding="utf-8")
            env = os.environ.copy()
            exec_line = ""
            for line in text.splitlines():
                if line.startswith("Environment="):
                    val = line[len("Environment="):]
                    if val.startswith('"') and val.endswith('"'):
                        val = val[1:-1].replace('\\\\"', '"').replace("\\\\\\\\", "\\\\").replace("%%", "%")
                    k, v = val.split("=", 1)
                    env[k] = v
                elif line.startswith("ExecStart="):
                    exec_line = line[len("ExecStart="):]
            argv = shlex.split(exec_line)
            argv = [a.replace("%%", "%").replace("$$", "$") for a in argv]
            proc = subprocess.Popen(argv, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    start_new_session=True)
            PID_FILE.write_text(str(proc.pid), encoding="utf-8")
            sys.exit(0)
        if cmd == "disable":
            ENABLED_FILE.unlink(missing_ok=True)
            if PID_FILE.exists():
                try:
                    os.kill(int(PID_FILE.read_text().strip()), signal.SIGTERM)
                except OSError:
                    pass
                PID_FILE.unlink(missing_ok=True)
            sys.exit(0)
        sys.exit(0)
    """))


def make_mock_launchctl(bin_dir: Path, daemon_pid_file: Path, loaded_file: Path,
                        launch_log: Path, *, fail_load: bool = False) -> None:
    make_executable(bin_dir / "launchctl", textwrap.dedent(f"""\
        #!{sys.executable}
        import os
        import plistlib
        import signal
        import subprocess
        import sys
        from pathlib import Path

        LOG = Path({str(launch_log)!r})
        PID_FILE = Path({str(daemon_pid_file)!r})
        LOADED_FILE = Path({str(loaded_file)!r})
        FAIL_LOAD = {fail_load!r}

        args = sys.argv[1:]
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(" ".join(args) + "\\n")

        if not args:
            sys.exit(1)
        cmd = args[0]
        if cmd in ("bootout", "unload"):
            if PID_FILE.exists():
                try:
                    os.kill(int(PID_FILE.read_text().strip()), signal.SIGTERM)
                except OSError:
                    pass
                PID_FILE.unlink(missing_ok=True)
            LOADED_FILE.unlink(missing_ok=True)
            sys.exit(0)
        if cmd in ("bootstrap", "load"):
            if FAIL_LOAD:
                sys.exit(1)
            plist_path = Path(args[-1])
            with open(plist_path, "rb") as fh:
                data = plistlib.load(fh)
            argv = [str(x) for x in data["ProgramArguments"]]
            wd = data.get("WorkingDirectory") or None
            proc = subprocess.Popen(argv, cwd=wd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                    start_new_session=True)
            PID_FILE.write_text(str(proc.pid), encoding="utf-8")
            LOADED_FILE.write_text(str(plist_path), encoding="utf-8")
            sys.exit(0)
        sys.exit(0)
    """))


@case
def test_install_sh_launcher_daemon_spaces_and_hermes_autolink():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-launcher-"))
    pid_file: Path | None = None
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)
        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Darwin\\n'\n")

        home_dir = root / "home with spaces"
        home_dir.mkdir()
        hermes_dir = root / "hermes dir with spaces"
        hermes_dir.mkdir()
        port = free_port()

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["HERMES_HOME"] = str(hermes_dir)

        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res.returncode, 0, f"launcher install failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")

        data_dir = hermes_dir / "eventmem"
        venv_dir = data_dir / "venv"
        launcher = data_dir / "daemon.sh"
        pid_file = data_dir / "daemon.pid"
        plist_path = home_dir / "Library" / "LaunchAgents" / "com.eventmem.daemon.plist"

        check(not plist_path.exists(), "default macOS install does not create LaunchAgent plist")
        check((venv_dir / "bin" / "eventmem-daemon").exists(), "eventmem-daemon CLI installed in venv")
        check(launcher.exists(), "generated daemon.sh launcher")
        launcher_text = launcher.read_text(encoding="utf-8")
        check("eventmem-daemon" in launcher_text, "launcher invokes eventmem-daemon")
        check("--host 127.0.0.1" in launcher_text, "launcher pins loopback host")
        check(f"--port {port}" in launcher_text, "launcher pins port")
        check("--idle-timeout 0" in launcher_text, "daemon.sh defaults idle-timeout to 0 for old launch paths")

        health = fetch_health(port)
        check_eq(health.get("lifecycle"), {"mode": "on-demand", "idle_timeout": 600},
                 "fresh default detached startup uses 600s idle timeout")

        pip_lines = pip_log.read_text(encoding="utf-8").splitlines()
        check(any("core[vector]" in line for line in pip_lines), f"pip installed core[vector]: {pip_lines}")
        check(any(line.strip().endswith("pyyaml") for line in pip_lines), f"pip installed pyyaml: {pip_lines}")

        # HERMES_HOME existed beforehand, so Hermes plugins must be auto-linked.
        check((hermes_dir / "plugins" / "eventmem").is_symlink(), "auto-linked Hermes when HERMES_HOME exists")

        # Selfcheck ran and final instructions include URL + recommended + custom model prompt.
        check("self-check" in res.stdout, "ran tools/selfcheck.py")
        check(f"http://127.0.0.1:{port}" in res.stdout, "printed service URL")
        check("ggml-org/lev-GGUF" in res.stdout, "printed recommended lev model")
        check("Custom model" in res.stdout, "printed custom model prompt")

        # Uninstall cleanly stops the background daemon and removes launcher.
        res_un = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--uninstall", "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check("stopped daemon" in res_un.stdout, "uninstall stopped background daemon")
        check(not launcher.exists(), "uninstall removed daemon.sh")
        check((data_dir / "events.db").exists(), "uninstall kept database")
    finally:
        if pid_file and pid_file.exists():
            try:
                os.kill(int(pid_file.read_text(encoding="utf-8").strip()), 15)
            except Exception:
                pass
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_daemon_sh_forwards_args_with_default_zero():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-fwd-"))
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)
        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")

        home_dir = root / "home"
        home_dir.mkdir()
        hermes_dir = root / "hermes home"
        hermes_dir.mkdir()
        port = free_port()

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["HERMES_HOME"] = str(hermes_dir)

        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--no-service", "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res.returncode, 0, f"--no-service failed: {res.stderr}")

        data_dir = hermes_dir / "eventmem"
        launcher = data_dir / "daemon.sh"
        check(launcher.exists(), "daemon.sh always generated even with --no-service")

        # Replace eventmem-daemon in venv with an argv recorder to inspect forwarded args.
        argv_log = root / "argv.json"
        make_executable(data_dir / "venv" / "bin" / "eventmem-daemon", textwrap.dedent(f"""\
            #!{sys.executable}
            import json
            import sys
            with open({str(argv_log)!r}, "w", encoding="utf-8") as fh:
                json.dump(sys.argv[1:], fh)
        """))

        # 1. Old launch path (no args) -> defaults to --host 127.0.0.1 --port <port> --idle-timeout 0
        subprocess.run([str(launcher)], env=env, check=True)
        args1 = json.loads(argv_log.read_text(encoding="utf-8"))
        check_eq(args1.count("--host"), 1, f"single --host: {args1}")
        check_eq(args1[args1.index("--host") + 1], "127.0.0.1", "default host")
        check_eq(args1.count("--port"), 1, f"single --port: {args1}")
        check_eq(args1[args1.index("--port") + 1], str(port), "default port")
        check_eq(args1.count("--idle-timeout"), 1, f"single --idle-timeout: {args1}")
        check_eq(args1[args1.index("--idle-timeout") + 1], "0", "default idle-timeout is 0")

        # 2. Detached startup forwarding --idle-timeout 600
        subprocess.run([str(launcher), "--idle-timeout", "600"], env=env, check=True)
        args2 = json.loads(argv_log.read_text(encoding="utf-8"))
        check_eq(args2.count("--idle-timeout"), 1, f"no duplicate --idle-timeout: {args2}")
        check_eq(args2[args2.index("--idle-timeout") + 1], "600", "forwarded --idle-timeout 600")

        # 3. Custom --host/--port/--idle-timeout forwarded without duplication
        subprocess.run(
            [str(launcher), "--host", "127.0.0.1", "--port", "19999", "--idle-timeout", "45"],
            env=env,
            check=True,
        )
        args3 = json.loads(argv_log.read_text(encoding="utf-8"))
        check_eq(args3.count("--host"), 1, f"single --host: {args3}")
        check_eq(args3.count("--port"), 1, f"single --port: {args3}")
        check_eq(args3.count("--idle-timeout"), 1, f"single --idle-timeout: {args3}")
        check_eq(args3[args3.index("--port") + 1], "19999", "forwarded custom port")
        check_eq(args3[args3.index("--idle-timeout") + 1], "45", "forwarded custom idle-timeout")
    finally:
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_systemd_user_mock_and_no_hermes_skip():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-systemd-"))
    daemon_pid_file = root / "mock-daemon.pid"
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        sys_log = root / "systemctl.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)

        home_dir = root / "linux home with spaces"
        home_dir.mkdir()
        xdg_dir = root / "xdg config with spaces"
        unit_file = xdg_dir / "systemd" / "user" / "eventmem-daemon.service"
        enabled_file = root / "systemd-enabled"
        port = free_port()

        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")
        make_mock_systemctl(bin_dir, unit_file, daemon_pid_file, enabled_file, sys_log)

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["XDG_CONFIG_HOME"] = str(xdg_dir)
        # Note: $HOME/.hermes does NOT exist yet, so Hermes plugins must NOT be linked.

        # 1. Fresh default on Linux: NO systemd registration, detached with idle-timeout 600.
        res_def = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res_def.returncode, 0, f"default linux install failed:\nSTDOUT:\n{res_def.stdout}\nSTDERR:\n{res_def.stderr}")
        check(not unit_file.exists(), "fresh default does not create eventmem-daemon.service")
        check(not enabled_file.exists(), "fresh default does not enable systemd unit")
        check((home_dir / ".hermes" / "eventmem" / "daemon.sh").exists(), "fresh default generates daemon.sh")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "on-demand", "idle_timeout": 600},
                 "fresh default runs detached daemon with 600s idle timeout")
        check(not (home_dir / ".hermes" / "plugins").exists(),
              "did not create Hermes symlinks when ~/.hermes did not exist")

        # 2. Explicit --autostart: gracefully stops detached daemon, creates & enables systemd unit with idle-timeout 0.
        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res.returncode, 0, f"systemd --autostart install failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")

        check(unit_file.exists(), "created eventmem-daemon.service")
        unit_text = unit_file.read_text(encoding="utf-8")
        check("ExecStart=" in unit_text and "eventmem-daemon" in unit_text, "unit runs eventmem-daemon")
        check(f"--host 127.0.0.1 --port {port}" in unit_text, "unit binds loopback and port")
        check("--idle-timeout 0" in unit_text, "autostart unit runs persistent idle-timeout 0")

        # Validate unit syntax with systemd-analyze if available.
        sa = shutil.which("systemd-analyze")
        if sa:
            sa_res = subprocess.run([sa, "verify", str(unit_file)], capture_output=True, text=True)
            check("Invalid" not in sa_res.stderr and "Failed to parse" not in sa_res.stderr,
                  f"systemd-analyze parse issue: {sa_res.stderr}")

        sys_calls = sys_log.read_text(encoding="utf-8").splitlines()
        check(any("daemon-reload" in c for c in sys_calls), "called daemon-reload")
        check(any("enable eventmem-daemon.service" in c for c in sys_calls), "enabled service")
        check(any("start eventmem-daemon.service" in c for c in sys_calls), "started service")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "--autostart runs persistent daemon with idle-timeout 0")

        check((home_dir / ".hermes" / "eventmem" / "venv" / "bin" / "python").exists(),
              "created venv under $HOME/.hermes/eventmem/venv")
        check(f"http://127.0.0.1:{port}" in res.stdout, "printed service URL")
        check("systemctl --user status eventmem-daemon.service" in res.stdout, "printed systemd status hint")

        # 3. Default rerun preserves enabled eventmem-daemon.service and persistent mode.
        unit_file.write_text(unit_text + "\n# preserved-marker\n", encoding="utf-8")
        res_rerun = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res_rerun.returncode, 0, f"default rerun failed: {res_rerun.stderr}")
        check(enabled_file.exists(), "default rerun preserves enabled unit")
        check("# preserved-marker" in unit_file.read_text(encoding="utf-8"),
              "default rerun preserves unit file without overwriting")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "default rerun preserves persistent mode")

        # 3b. An enabled installer-owned unit written by an older version has no --idle-timeout in
        # ExecStart.  The default rerun must pin an explicit 0 (an inherited EVENTMEM_IDLE_TIMEOUT
        # would otherwise silently make the preserved service on-demand) while leaving enablement,
        # drop-ins and every other unit line untouched.
        legacy_text = unit_text.replace(" --idle-timeout 0", "")
        check("--idle-timeout" not in legacy_text, "legacy fixture omits the idle flag")
        legacy_text = legacy_text.replace(
            "[Service]\n", "[Service]\nEnvironment=EVENTMEM_IDLE_TIMEOUT=120\n", 1)
        unit_file.write_text(legacy_text + "\n# preserved-marker\n", encoding="utf-8")
        dropin_dir = xdg_dir / "systemd" / "user" / "eventmem-daemon.service.d"
        dropin_dir.mkdir(parents=True, exist_ok=True)
        dropin = dropin_dir / "10-local.conf"
        dropin.write_text("[Service]\nNice=1\n", encoding="utf-8")
        res_legacy = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_legacy.returncode, 0,
                 f"legacy unit rerun failed:\n{res_legacy.stdout}\n{res_legacy.stderr}")
        fixed_text = unit_file.read_text(encoding="utf-8")
        check_eq(fixed_text.count("ExecStart="), 1, "legacy unit still has exactly one ExecStart=")
        check("--idle-timeout 0" in fixed_text,
              "default rerun pinned --idle-timeout 0 on the preserved legacy unit")
        check("# preserved-marker" in fixed_text, "legacy unit rerun kept unrelated unit content")
        check_eq(dropin.read_text(encoding="utf-8"), "[Service]\nNice=1\n",
                 "legacy unit rerun kept the drop-in")
        check(enabled_file.exists(), "legacy unit rerun kept the enable link")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "the explicit flag wins over an inherited EVENTMEM_IDLE_TIMEOUT")

        # 4. Explicit --no-autostart removes unit registration, keeps data, and restarts detached 600s.
        res_no = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--no-autostart", "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res_no.returncode, 0, f"--no-autostart failed:\nSTDOUT:\n{res_no.stdout}\nSTDERR:\n{res_no.stderr}")
        check(not unit_file.exists(), "--no-autostart removed owned unit file")
        check(not enabled_file.exists(), "--no-autostart disabled unit")
        check((home_dir / ".hermes" / "eventmem" / "events.db").exists(), "--no-autostart kept events.db")
        check((home_dir / ".hermes" / "eventmem" / "daemon.sh").exists(), "--no-autostart kept daemon.sh")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "on-demand", "idle_timeout": 600},
                 "--no-autostart switched back to detached 600s")

        # 5. Uninstall cleanly stops detached daemon and removes daemon.sh, keeping events.db.
        subprocess.run(
            ["sh", str(REPO / "install.sh"), "--uninstall", "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check(not (home_dir / ".hermes" / "eventmem" / "daemon.sh").exists(), "uninstall removed daemon.sh")
        check((home_dir / ".hermes" / "eventmem" / "events.db").exists(), "uninstall kept events.db")

        # 5b. A symlinked unit path belongs to whoever manages the link: even with installer-looking
        # content it is custom, so the installer must never rewrite it (os.replace would swap the
        # symlink for a regular file).
        linked_target = root / "linked-elsewhere.service"
        linked_target.write_text(unit_text, encoding="utf-8")
        unit_file.symlink_to(linked_target)
        enabled_file.write_text("enabled\n", encoding="utf-8")
        res_link = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_link.returncode, 0, f"symlinked unit rerun failed:\n{res_link.stdout}\n{res_link.stderr}")
        check("custom eventmem-daemon.service preserved untouched" in res_link.stdout,
              f"symlinked unit reported custom: {res_link.stdout}")
        check(unit_file.is_symlink(), "default kept the symlinked unit a symlink")
        check_eq(os.readlink(unit_file), str(linked_target), "symlink target unchanged")
        check_eq(linked_target.read_text(encoding="utf-8"), unit_text, "symlinked unit content untouched")
    finally:
        for pf in (daemon_pid_file, root / "linux home with spaces" / ".hermes" / "eventmem" / "daemon.pid"):
            if pf.exists():
                try:
                    os.kill(int(pf.read_text(encoding="utf-8").strip()), 15)
                except Exception:
                    pass
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_custom_registration_and_worker_untouched():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-custom-"))
    daemon_pid_file = root / "mock-daemon.pid"
    worker_proc = None
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        sys_log = root / "systemctl.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)

        home_dir = root / "home"
        home_dir.mkdir()
        xdg_dir = root / "xdg"
        systemd_dir = xdg_dir / "systemd" / "user"
        systemd_dir.mkdir(parents=True)
        unit_file = systemd_dir / "eventmem-daemon.service"
        worker_unit = systemd_dir / "eventmem-worker.service"
        enabled_file = root / "systemd-enabled"
        enabled_file.write_text("enabled\n", encoding="utf-8")

        # Custom eventmem-daemon.service (unrelated path/command) and separate eventmem-worker.service.
        custom_content = "[Unit]\nDescription=custom user daemon\n[Service]\nExecStart=/usr/local/bin/my-custom-daemon\n"
        worker_content = "[Unit]\nDescription=eventmem worker\n[Service]\nExecStart=/usr/bin/python3 run.py worker\n"
        unit_file.write_text(custom_content, encoding="utf-8")
        worker_unit.write_text(worker_content, encoding="utf-8")

        # Live separate eventmem-worker process (must NEVER be killed!).
        worker_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(60)", "run.py", "worker",
             "--db", str(home_dir / ".hermes" / "eventmem" / "events.db")],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

        port = free_port()
        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")
        make_mock_systemctl(bin_dir, unit_file, daemon_pid_file, enabled_file, sys_log)

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["XDG_CONFIG_HOME"] = str(xdg_dir)

        # Default rerun preserves custom unit and worker unit.
        res_def = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_def.returncode, 0, f"default with custom unit failed: {res_def.stderr}")
        check_eq(unit_file.read_text(encoding="utf-8"), custom_content, "default preserved custom unit")
        check_eq(worker_unit.read_text(encoding="utf-8"), worker_content, "default preserved worker unit")
        check(worker_proc.poll() is None, "eventmem-worker still alive after default")

        # Explicit --autostart warns and refuses to overwrite custom registration.
        res_auto = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_auto.returncode, 0, f"--autostart with custom unit failed: {res_auto.stderr}")
        check("custom" in res_auto.stderr.lower() and "warning" in res_auto.stderr.lower(),
              f"warned about custom unit on --autostart: {res_auto.stderr}")
        check_eq(unit_file.read_text(encoding="utf-8"), custom_content, "--autostart did not overwrite custom unit")

        # --no-autostart and --uninstall warn and never delete/disable custom unit or worker.
        res_no = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--no-autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_no.returncode, 0, f"--no-autostart failed: {res_no.stderr}")
        check("warning" in res_no.stderr.lower(), f"warned on --no-autostart with custom unit: {res_no.stderr}")
        check_eq(unit_file.read_text(encoding="utf-8"), custom_content, "--no-autostart did not delete custom unit")
        check(enabled_file.exists(), "--no-autostart did not disable custom unit")
        check(worker_proc.poll() is None, "eventmem-worker still alive after --no-autostart")

        res_un = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--uninstall", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_un.returncode, 0, f"--uninstall failed: {res_un.stderr}")
        check_eq(unit_file.read_text(encoding="utf-8"), custom_content, "--uninstall did not delete custom unit")
        check_eq(worker_unit.read_text(encoding="utf-8"), worker_content, "--uninstall did not delete worker unit")
        check(worker_proc.poll() is None, "eventmem-worker still alive after --uninstall")
    finally:
        if worker_proc and worker_proc.poll() is None:
            worker_proc.terminate()
            worker_proc.wait(timeout=2)
        pid_f = root / "home" / ".hermes" / "eventmem" / "daemon.pid"
        if pid_f.exists():
            try:
                os.kill(int(pid_f.read_text(encoding="utf-8").strip()), 15)
            except Exception:
                pass
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_macos_launchagent_lifecycle_and_warnings():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-macos-"))
    daemon_pid_file = root / "launchd-daemon.pid"
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        launch_log = root / "launchctl.log"
        loaded_file = root / "launchd-loaded"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)

        home_dir = root / "mac home"
        home_dir.mkdir()
        plist_path = home_dir / "Library" / "LaunchAgents" / "com.eventmem.daemon.plist"
        port = free_port()

        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Darwin\\n'\n")
        make_mock_launchctl(bin_dir, daemon_pid_file, loaded_file, launch_log)

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)

        # 1. Explicit --autostart on macOS writes LaunchAgents plist and loads it with --idle-timeout 0.
        res_auto = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_auto.returncode, 0, f"macOS --autostart failed:\n{res_auto.stdout}\n{res_auto.stderr}")
        check(plist_path.exists(), "created macOS LaunchAgent plist")
        with open(plist_path, "rb") as fh:
            plist_data = plistlib.load(fh)
        check_eq(plist_data.get("Label"), "com.eventmem.daemon", "LaunchAgent label")
        check("--idle-timeout" in plist_data["ProgramArguments"] and "0" in plist_data["ProgramArguments"],
                 f"LaunchAgent runs persistent 0: {plist_data['ProgramArguments']}")
        check(loaded_file.exists(), "launchctl loaded LaunchAgent")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "macOS --autostart runs persistent 0")

        # 2. Default rerun preserves existing LaunchAgent plist.
        plist_data["Comment"] = "preserve-me"
        with open(plist_path, "wb") as fh:
            plistlib.dump(plist_data, fh)
        res_rerun = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_rerun.returncode, 0, f"macOS default rerun failed: {res_rerun.stderr}")
        with open(plist_path, "rb") as fh:
            plist_after = plistlib.load(fh)
        check_eq(plist_after.get("Comment"), "preserve-me", "default rerun preserved existing plist")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "macOS default rerun keeps persistent 0")

        # 3. --no-autostart removes owned LaunchAgent plist, keeps data, restarts detached 600s.
        res_no = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--no-autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_no.returncode, 0, f"macOS --no-autostart failed: {res_no.stderr}")
        check(not plist_path.exists(), "--no-autostart removed owned plist")
        check((home_dir / ".hermes" / "eventmem" / "events.db").exists(), "--no-autostart kept database")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "on-demand", "idle_timeout": 600},
                 "--no-autostart switched to detached 600s")

        # Uninstall stops detached daemon before testing failed launchctl warning.
        subprocess.run(
            ["sh", str(REPO / "install.sh"), "--uninstall", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True, check=True,
        )

        # 4. Failing launchctl on --autostart warns instead of falsifying success.
        make_mock_launchctl(bin_dir, daemon_pid_file, loaded_file, launch_log, fail_load=True)
        res_fail = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res_fail.returncode, 0, f"macOS --autostart fallback failed: {res_fail.stderr}")
        check("warning" in res_fail.stderr.lower() and "launchagent" in res_fail.stderr.lower(),
              f"warned when launchctl failed: {res_fail.stderr}")
        check("LaunchAgent active" not in res_fail.stdout, "did not falsely claim LaunchAgent active")
    finally:
        for pf in (daemon_pid_file, root / "mac home" / ".hermes" / "eventmem" / "daemon.pid"):
            if pf.exists():
                try:
                    os.kill(int(pf.read_text(encoding="utf-8").strip()), 15)
                except Exception:
                    pass
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_systemd_unavailable_autostart_warns():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-nosysd-"))
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        sys_log = root / "systemctl.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)
        home_dir = root / "home"
        home_dir.mkdir()
        xdg_dir = root / "xdg"
        unit_file = xdg_dir / "systemd" / "user" / "eventmem-daemon.service"
        enabled_file = root / "enabled"
        port = free_port()

        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")
        make_mock_systemctl(bin_dir, unit_file, root / "mpid", enabled_file, sys_log, fail_show_env=True)

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["XDG_CONFIG_HOME"] = str(xdg_dir)

        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check_eq(res.returncode, 0, f"fallback failed: {res.stderr}")
        check("warning" in res.stderr.lower() and "boot autostart" in res.stderr.lower(),
              f"warned when systemd --user unavailable: {res.stderr}")
        check(not unit_file.exists(), "did not create systemd unit when unavailable")
        check_eq(fetch_health(port).get("lifecycle"), {"mode": "persistent", "idle_timeout": 0},
                 "detached fallback honored persistent idle-timeout 0")
    finally:
        pf = root / "home" / ".hermes" / "eventmem" / "daemon.pid"
        if pf.exists():
            try:
                os.kill(int(pf.read_text(encoding="utf-8").strip()), 15)
            except Exception:
                pass
        shutil.rmtree(root, ignore_errors=True)


@case
def test_install_sh_never_displaces_ssh_tunnel_or_worker_or_other_db():
    root = Path(tempfile.mkdtemp(prefix="eventmem-sh-safety-"))
    worker_proc = None
    httpd = None
    try:
        bin_dir = root / "mock bin"
        pip_log = root / "pip.log"
        fake_py = install_fake_python_with_pip_shim(bin_dir, pip_log)
        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")

        home_dir = root / "home"
        home_dir.mkdir()
        db_path = home_dir / ".hermes" / "eventmem" / "events.db"

        # 1. Conflicting CLI flags --autostart + --no-autostart fail cleanly.
        res_conflict = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--autostart", "--no-autostart"],
            cwd=REPO, env=isolated_env(home_dir, path_prefix=bin_dir), capture_output=True, text=True,
        )
        check_eq(res_conflict.returncode, 2, "conflicting autostart flags rejected")

        # 2. Simulate an SSH tunnel answering /api/health with the same DB path but a local worker PID.
        worker_proc = subprocess.Popen(
            [sys.executable, "-c", "import time; time.sleep(60)", "run.py", "worker", "--db", str(db_path)],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        payload = {"db": str(db_path), "pid": worker_proc.pid}
        shutdown_calls = []

        class TunnelHandler(BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                if self.path == "/api/health":
                    body = json.dumps({
                        "status": "ok",
                        "service": "eventmem-daemon",
                        "api": 1,
                        "schema": 12,
                        "db": payload["db"],
                        "pid": payload["pid"],
                    }).encode("utf-8")
                    self.send_response(200)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                else:
                    self.send_response(404)
                    self.end_headers()

            def do_POST(self):
                shutdown_calls.append(self.path)
                self.send_response(500)
                self.end_headers()

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), TunnelHandler)
        port = int(httpd.server_address[1])
        t = threading.Thread(target=httpd.serve_forever, daemon=True)
        t.start()

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)

        res_tunnel = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check(res_tunnel.returncode != 0, "refused to displace unowned tunnel/worker listener")
        check("ownership" in res_tunnel.stderr.lower() or "tunnel" in res_tunnel.stderr.lower(),
              f"explained ownership safety refusal: {res_tunnel.stderr}")
        check(worker_proc.poll() is None, "did not kill worker PID")
        check_eq(shutdown_calls, [], "never posted /api/shutdown to unowned tunnel")

        # 3. Different DB path on port is also refused.
        payload["db"] = str(root / "other" / "events.db")
        res_other = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO, env=env, capture_output=True, text=True,
        )
        check(res_other.returncode != 0, "refused to displace daemon with different db")
        check_eq(shutdown_calls, [], "never posted /api/shutdown to other db daemon")
    finally:
        if httpd is not None:
            httpd.shutdown()
            httpd.server_close()
        if worker_proc and worker_proc.poll() is None:
            worker_proc.terminate()
            worker_proc.wait(timeout=2)
        shutil.rmtree(root, ignore_errors=True)


@case
def test_windows_piped_bootstrap_clones_and_fast_forwards_offline():
    if os.name != "nt" or not shutil.which("powershell") or not shutil.which("git"):
        raise SkipTest("requires Windows PowerShell and Git")
    with tempfile.TemporaryDirectory(prefix="eventmem-win-setup-") as tmp:
        root = Path(tmp)
        upstream = create_source_repo(root)
        app = root / "checkout with spaces"
        home = root / "hermes home"
        startup = root / "startup"
        startup.mkdir()
        venv = home / "eventmem" / "venv"
        env = dict(os.environ, EVENTMEM_REPO_URL=str(upstream), EVENTMEM_APP_DIR=str(app),
                   HERMES_HOME=str(home), EVENTMEM_STARTUP_DIR=str(startup),
                   GIT_AUTHOR_NAME="Offline test", GIT_COMMITTER_NAME="Offline test",
                   GIT_AUTHOR_EMAIL="test@example.invalid", GIT_COMMITTER_EMAIL="test@example.invalid",
                   PIP_NO_INDEX="1", EVENTMEM_TEST_INSTALLER=str(REPO / "install.ps1"))
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True)
        # Exercise the script with real Git and a fake pip, health response, and task command.
        pip = venv / "Lib" / "site-packages" / "pip"
        pip.mkdir(parents=True)
        (pip / "__init__.py").touch()
        (pip / "__main__.py").write_text("print('offline pip process stdout')\n", encoding="ascii")
        (upstream / "tools" / "selfcheck.py").write_text("print('offline selfcheck')\n", encoding="ascii")
        (upstream / "adapters" / "hermes" / "run.py").write_text("import sys; sys.exit(0)\n", encoding="ascii")
        subprocess.run(["git", "commit", "-am", "mock selfcheck"], cwd=upstream, env=env, check=True, capture_output=True)
        ps = r"""
            $ProgressPreference = 'SilentlyContinue'
            $db = Join-Path $env:HERMES_HOME 'eventmem\events.db'
            function Invoke-RestMethod {
                param([string]$Method = 'Get', [string]$Uri = '')
                if ($Uri -like '*/api/shutdown') { return @{ ok = $true } }
                return @{ status='ok'; service='eventmem-daemon'; schema=12; db=$db; pid=999999 }
            }
            function Get-CimInstance {
                [pscustomobject]@{
                    ProcessId = 999999
                    CommandLine = ('"python.exe" "run.py" daemon --db "' + $db + '"')
                }
            }
            function schtasks { & $env:ComSpec /c 'exit 1' }
            (Get-Content -Raw $env:EVENTMEM_TEST_INSTALLER) | Invoke-Expression
        """
        command = ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                   "-EncodedCommand",
                   base64.b64encode(ps.encode("utf-16-le")).decode("ascii")]

        def run():
            proc = subprocess.run(command, cwd=root, env=env, capture_output=True, timeout=45)
            output = (proc.stdout + proc.stderr).decode("utf-8", errors="replace")
            check_eq(proc.returncode, 0, output)
            check("Service URL: http://127.0.0.1:9123" in output and "offline selfcheck" in output, output)
            return output

        check("cloning eventmem" in run(), "outside the repository, IEX clones the source")
        cmd_text = (home / "eventmem" / "daemon.cmd").read_text(encoding="utf-8", errors="replace")
        check("--idle-timeout 0" in cmd_text and "%*" in cmd_text, "generated daemon.cmd forwards args with 0 default")
        check(not (startup / "eventmem-daemon.lnk").exists(), "fresh default creates no Startup shortcut")
        marker = upstream / "MARKER.txt"
        marker.write_text("v2\n", encoding="ascii")
        subprocess.run(["git", "commit", "-am", "v2"], cwd=upstream, env=env, check=True, capture_output=True)
        check("fast-forward" in run(), "second invocation fast-forwards a clean checkout")
        check_eq((app / "MARKER.txt").read_text(encoding="ascii").strip(), "v2", "updated marker")
        (app / "MARKER.txt").write_text("local\n", encoding="ascii")
        check("dirty checkout" in run(), "does not overwrite user edits")
        check_eq((app / "MARKER.txt").read_text(encoding="ascii").strip(), "local", "preserved marker")


PS_RUN_TEMPLATE = r"""
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$db = __DB__
$cmdPath = __CMDPATH__
$daemonPid = __DAEMONPID__
$taskMode = __TASKMODE__
$healthMode = __HEALTHMODE__
$cimMode = __CIMMODE__
$createRc = __CREATERC__
$deleteRc = __DELETERC__
$logFile = __LOGFILE__
$script:taskDeleted = $false

function Invoke-RestMethod {
    param([string]$Method = 'Get', [string]$Uri = '')
    if ($Uri -like '*/api/shutdown') {
        Stop-Process -Id $daemonPid -Force -ErrorAction SilentlyContinue
        return @{ ok = $true }
    }
    if ($healthMode -eq 'owned') {
        return @{ status='ok'; service='eventmem-daemon'; schema=12; db=$db; pid=$daemonPid }
    }
    if ($healthMode -eq 'tunnel') {
        return @{ status='ok'; service='eventmem-daemon'; schema=12; db=$db; pid=($daemonPid + 1) }
    }
    return $null
}

function Get-CimInstance {
    if ($cimMode -eq 'owned') {
        return [pscustomobject]@{
            ProcessId = $daemonPid
            CommandLine = ('"python.exe" "run.py" daemon --db "' + $db + '"')
        }
    }
    if ($cimMode -eq 'worker') {
        return [pscustomobject]@{
            ProcessId = ($daemonPid + 1)
            CommandLine = ('"python.exe" "run.py" worker --db "' + $db + '"')
        }
    }
    return @()
}

function schtasks {
    Add-Content -Path $logFile -Value ($args -join ' ')
    $joined = $args -join ' '
    if ($joined -like '*/query*') {
        if (($taskMode -eq 'owned') -and (-not $script:taskDeleted)) {
            $esc = [System.Security.SecurityElement]::Escape($cmdPath)
            Write-Output ('<?xml version="1.0"?><Task><Actions><Exec><Command>' + $esc + '</Command></Exec></Actions></Task>')
            & $env:ComSpec /c 'exit 0'
            return
        }
        if ($taskMode -eq 'custom') {
            Write-Output '<?xml version="1.0"?><Task><Actions><Exec><Command>"C:\custom\other.cmd"</Command></Exec></Actions></Task>'
            & $env:ComSpec /c 'exit 0'
            return
        }
        & $env:ComSpec /c 'exit 1'
        return
    }
    if ($joined -like '*/create*') {
        & $env:ComSpec /c ("exit " + $createRc)
        return
    }
    if ($joined -like '*/delete*') {
        if ($deleteRc -eq 0) { $script:taskDeleted = $true }
        & $env:ComSpec /c ("exit " + $deleteRc)
        return
    }
    & $env:ComSpec /c 'exit 0'
}

& __INSTALLER__ -RepoRoot __REPO__ -HomeDir __HOME__ -Port __PORT__ -NoPythonInstall __EXTRA_ARGS__
"""


@case
def test_windows_ps5_lifecycle_modes_and_ownership_safety():
    if os.name != "nt" or not shutil.which("powershell"):
        raise SkipTest("requires Windows PowerShell 5.1")
    with tempfile.TemporaryDirectory(prefix="eventmem-win-life-") as tmp:
        root = Path(tmp)
        repo = create_source_repo(root)
        home = root / "hermes home"
        startup = root / "startup dir"
        startup.mkdir()
        venv = home / "eventmem" / "venv"
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True)
        pip = venv / "Lib" / "site-packages" / "pip"
        pip.mkdir(parents=True)
        (pip / "__init__.py").touch()
        (pip / "__main__.py").write_text("print('ok pip')\n", encoding="ascii")
        (repo / "tools" / "selfcheck.py").write_text("print('ok selfcheck')\n", encoding="ascii")
        (repo / "adapters" / "hermes" / "run.py").write_text("import sys; sys.exit(0)\n", encoding="ascii")
        data_dir = home / "eventmem"
        db_path = data_dir / "events.db"
        db_path.write_text("fake-db", encoding="utf-8")
        port = free_port()

        def run_ps(extra_args: str, *, task_mode: str = "absent", health_mode: str = "owned",
                   cim_mode: str = "owned", create_rc: int = 0, delete_rc: int = 0):
            log_file = root / "schtasks.log"
            log_file.unlink(missing_ok=True)
            # A real python.exe supplies the owned-daemon pid so Get-Process / Wait-PidExit /
            # Stop-Process run against a live process instead of a made-up integer.
            sleeper = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(120)"])
            try:
                ps_script = textwrap.dedent(PS_RUN_TEMPLATE)
                for token, value in (
                    ("__DB__", ps_lit(db_path)),
                    ("__CMDPATH__", ps_lit(data_dir / "daemon.cmd")),
                    ("__DAEMONPID__", str(sleeper.pid)),
                    ("__TASKMODE__", ps_lit(task_mode)),
                    ("__HEALTHMODE__", ps_lit(health_mode)),
                    ("__CIMMODE__", ps_lit(cim_mode)),
                    ("__CREATERC__", str(create_rc)),
                    ("__DELETERC__", str(delete_rc)),
                    ("__LOGFILE__", ps_lit(log_file)),
                    ("__INSTALLER__", ps_lit(repo / "install.ps1")),
                    ("__REPO__", ps_lit(repo)),
                    ("__HOME__", ps_lit(home)),
                    ("__PORT__", str(port)),
                    ("__EXTRA_ARGS__", extra_args),
                ):
                    ps_script = ps_script.replace(token, value)
                env = dict(os.environ, EVENTMEM_STARTUP_DIR=str(startup), HERMES_HOME=str(home))
                proc = subprocess.run(
                    ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass",
                     "-EncodedCommand", base64.b64encode(ps_script.encode("utf-16-le")).decode("ascii")],
                    cwd=root, env=env, capture_output=True, timeout=90,
                )
            finally:
                if sleeper.poll() is None:
                    sleeper.kill()
                sleeper.wait()
            out = (proc.stdout + proc.stderr).decode("utf-8", errors="replace")
            calls = log_file.read_text(encoding="utf-8").splitlines() if log_file.exists() else []
            return proc.returncode, out, calls

        # 1. Fresh default: no scheduled task created, no .lnk created, idle-timeout 600.
        rc, out, calls = run_ps("")
        check_eq(rc, 0, out)
        check(not any("/create" in c for c in calls), f"fresh default must not create task: {calls}")
        check(not (startup / "eventmem-daemon.lnk").exists(), "fresh default must not create Startup .lnk")
        check("--idle-timeout 600" in out, f"fresh default runs 600s: {out}")

        # 2. -Autostart with schtasks failing falls back to Startup .lnk (with hidden pythonw launcher).
        rc, out, calls = run_ps("-Autostart", create_rc=1)
        check_eq(rc, 0, out)
        check((startup / "eventmem-daemon.lnk").exists(), "-Autostart fallback created Startup .lnk")
        check((data_dir / "daemon-launch.pyw").exists(), "-Autostart created hidden daemon-launch.pyw")
        check("--idle-timeout 0" in out, f"-Autostart uses 0: {out}")

        # 3. Default rerun preserves existing Startup .lnk AND a local previous run.py shortcut intact.
        local_shortcut = startup / "start-eventmem.lnk"
        ps_mk = ('$s=(New-Object -ComObject WScript.Shell).CreateShortcut(' + ps_lit(local_shortcut) +
                 ');$s.TargetPath="python.exe";$s.Arguments="run.py daemon";$s.Save()')
        subprocess.run(["powershell", "-NoProfile", "-Command", ps_mk], check=True)
        rc, out, calls = run_ps("")
        check_eq(rc, 0, out)
        check(local_shortcut.exists(), "preserved local run.py shortcut")
        check((startup / "eventmem-daemon.lnk").exists(), "preserved eventmem-daemon.lnk")
        check("--idle-timeout 0" in out, f"preserved autostart keeps 0: {out}")

        # 4. -NoAutostart removes owned eventmem-daemon.lnk, preserves local run.py shortcut and events.db.
        rc, out, calls = run_ps("-NoAutostart")
        check_eq(rc, 0, out)
        check(not (startup / "eventmem-daemon.lnk").exists(), "-NoAutostart removed owned .lnk")
        check(local_shortcut.exists(), "-NoAutostart kept local run.py shortcut")
        check(db_path.exists(), "-NoAutostart kept events.db")
        check("--idle-timeout 600" in out, f"-NoAutostart uses 600s: {out}")

        # 4b. An installer-owned scheduled task is the "current enabled" registration on Windows:
        # default and -Autostart preserve it untouched at the persistent 0; -NoAutostart deletes it.
        rc, out, calls = run_ps("", task_mode="owned")
        check_eq(rc, 0, out)
        check(not any("/delete" in c for c in calls), f"default must not delete an owned task: {calls}")
        check(not any("/create" in c for c in calls), f"default must not re-create an owned task: {calls}")
        check("--idle-timeout 0" in out, f"existing owned task keeps the persistent default: {out}")

        rc, out, calls = run_ps("-Autostart", task_mode="owned")
        check_eq(rc, 0, out)
        check(not any("/delete" in c for c in calls), f"-Autostart must not delete an owned task: {calls}")
        check(not any("/create" in c for c in calls), f"-Autostart must not re-create an owned task: {calls}")
        check("preserved" in out.lower() and "--idle-timeout 0" in out, out)

        rc, out, calls = run_ps("-NoAutostart", task_mode="owned")
        check_eq(rc, 0, out)
        check(any("/delete" in c for c in calls), f"-NoAutostart deletes the owned task: {calls}")
        check("--idle-timeout 600" in out, f"-NoAutostart switches to on-demand 600: {out}")

        # 4c. With no registration at all, -Autostart registers a scheduled task (schtasks succeeds).
        rc, out, calls = run_ps("-Autostart", create_rc=0)
        check_eq(rc, 0, out)
        check(any("/create" in c for c in calls), f"-Autostart registered a task: {calls}")
        check("--idle-timeout 0" in out, out)

        # 5. Custom scheduled task is never overwritten/deleted and triggers warning.
        rc, out, calls = run_ps("-Autostart", task_mode="custom")
        check_eq(rc, 0, out)
        check("warning:" in out.lower() and "custom" in out.lower(), f"warned on custom task: {out}")
        check(not any("/create" in c for c in calls), "never overwrote custom task")

        rc, out, calls = run_ps("-Uninstall", task_mode="custom")
        check_eq(rc, 0, out)
        check("warning:" in out.lower() and "custom" in out.lower(), f"warned on custom task during uninstall: {out}")
        check(not any("/delete" in c for c in calls), "never deleted custom task")
        check(db_path.exists(), "-Uninstall kept events.db")
        check(local_shortcut.exists(), "-Uninstall kept local run.py shortcut")

        # 6. Refuses to displace SSH tunnel / worker process on port.
        rc, out, _ = run_ps("", health_mode="tunnel", cim_mode="worker")
        check(rc != 0, "refused to displace unowned tunnel/worker")
        check("ownership" in out.lower() or "refusing" in out.lower(), out)


def main() -> int:
    passed = failed = skipped = 0
    for fn in CASES:
        try:
            fn()
        except SkipTest as exc:
            skipped += 1
            print(f"SKIP {fn.__name__}: {exc}")
        except Exception:
            failed += 1
            print(f"FAIL {fn.__name__}")
            traceback.print_exc()
        else:
            passed += 1
            print(f"PASS {fn.__name__}")
    print(f"PASS {passed} / FAIL {failed} / SKIP {skipped}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
