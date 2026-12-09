#!/usr/bin/env python3
"""Isolated tests for root install.sh and install.ps1 service/bootstrap scripts.

Run directly:  python3 tests/test_service_scripts.py

All runs use temporary directories, mocked git/systemd/pip shims, and ephemeral ports.
Nothing touches the user's real $HOME, $HERMES_HOME, or running services.
"""

from __future__ import annotations

import base64
import os
import re
import shutil
import socket
import stat
import subprocess
import sys
import tempfile
import textwrap
import traceback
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

        check((venv_dir / "bin" / "eventmem-daemon").exists(), "eventmem-daemon CLI installed in venv")
        check(launcher.exists(), "generated daemon.sh launcher")
        launcher_text = launcher.read_text(encoding="utf-8")
        check("eventmem-daemon" in launcher_text, "launcher invokes eventmem-daemon")
        check("--host 127.0.0.1" in launcher_text, "launcher pins loopback host")
        check(f"--port {port}" in launcher_text, "launcher pins port")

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
            ["sh", str(REPO / "install.sh"), "--uninstall"],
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
        port = free_port()

        make_executable(bin_dir / "uname", "#!/bin/sh\nprintf 'Linux\\n'\n")
        # Mock systemctl that parses ExecStart from unit_file and starts/stops the real daemon.
        make_executable(bin_dir / "systemctl", textwrap.dedent(f"""\
            #!{sys.executable}
            import os
            import re
            import shlex
            import signal
            import subprocess
            import sys
            from pathlib import Path

            LOG = Path({str(sys_log)!r})
            UNIT = Path({str(unit_file)!r})
            PID_FILE = Path({str(daemon_pid_file)!r})

            args = sys.argv[1:]
            with open(LOG, "a", encoding="utf-8") as fh:
                fh.write(" ".join(args) + "\\n")

            if "--user" not in args:
                sys.exit(1)
            rest = [a for a in args if a not in ("--user", "--quiet")]
            if not rest:
                sys.exit(0)
            cmd = rest[0]
            if cmd in ("show-environment", "daemon-reload", "enable"):
                sys.exit(0)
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
                if PID_FILE.exists():
                    try:
                        os.kill(int(PID_FILE.read_text().strip()), signal.SIGTERM)
                    except OSError:
                        pass
                    PID_FILE.unlink(missing_ok=True)
                sys.exit(0)
            sys.exit(0)
        """))

        env = isolated_env(home_dir, path_prefix=bin_dir)
        env["EVENTMEM_PYTHON"] = str(fake_py)
        env["XDG_CONFIG_HOME"] = str(xdg_dir)
        # Note: $HOME/.hermes does NOT exist yet, so Hermes plugins must NOT be linked.

        res = subprocess.run(
            ["sh", str(REPO / "install.sh"), "--port", str(port)],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
        )
        check_eq(res.returncode, 0, f"systemd install failed:\nSTDOUT:\n{res.stdout}\nSTDERR:\n{res.stderr}")

        check(unit_file.exists(), "created eventmem-daemon.service")
        unit_text = unit_file.read_text(encoding="utf-8")
        check("ExecStart=" in unit_text and "eventmem-daemon" in unit_text, "unit runs eventmem-daemon")
        check(f"--host 127.0.0.1 --port {port}" in unit_text, "unit binds loopback and port")

        # Validate unit syntax with systemd-analyze if available.
        sa = shutil.which("systemd-analyze")
        if sa:
            sa_res = subprocess.run([sa, "verify", str(unit_file)], capture_output=True, text=True)
            # systemd-analyze verify may warn on non-standard user unit paths or missing default.target,
            # but must not report unit parse/ExecStart syntax errors.
            check("Invalid" not in sa_res.stderr and "Failed to parse" not in sa_res.stderr,
                  f"systemd-analyze parse issue: {sa_res.stderr}")

        sys_calls = sys_log.read_text(encoding="utf-8").splitlines()
        check(any("daemon-reload" in c for c in sys_calls), "called daemon-reload")
        check(any("enable eventmem-daemon.service" in c for c in sys_calls), "enabled service")
        check(any("start eventmem-daemon.service" in c for c in sys_calls), "started service")

        check(not (home_dir / ".hermes" / "plugins").exists(),
              "did not create Hermes symlinks when ~/.hermes did not exist")
        check((home_dir / ".hermes" / "eventmem" / "venv" / "bin" / "python").exists(),
              "created venv under $HOME/.hermes/eventmem/venv")
        check(f"http://127.0.0.1:{port}" in res.stdout, "printed service URL")
        check("systemctl --user status eventmem-daemon.service" in res.stdout, "printed systemd status hint")

        # Uninstall cleans up unit and stops mocked daemon.
        subprocess.run(
            ["sh", str(REPO / "install.sh"), "--uninstall"],
            cwd=REPO,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        check(not unit_file.exists(), "uninstall removed unit file")
    finally:
        if daemon_pid_file.exists():
            try:
                os.kill(int(daemon_pid_file.read_text(encoding="utf-8").strip()), 15)
            except Exception:
                pass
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
        venv = home / "eventmem" / "venv"
        env = dict(os.environ, EVENTMEM_REPO_URL=str(upstream), EVENTMEM_APP_DIR=str(app),
                   HERMES_HOME=str(home), GIT_AUTHOR_NAME="Offline test",
                   GIT_COMMITTER_NAME="Offline test", GIT_AUTHOR_EMAIL="test@example.invalid",
                   GIT_COMMITTER_EMAIL="test@example.invalid", PIP_NO_INDEX="1",
                   EVENTMEM_TEST_INSTALLER=str(REPO / "install.ps1"))
        subprocess.run([sys.executable, "-m", "venv", "--without-pip", str(venv)], check=True)
        # Exercise the script with real Git and a fake pip, health response, and task command.
        pip = venv / "Lib" / "site-packages" / "pip"
        pip.mkdir(parents=True)
        (pip / "__init__.py").touch()
        (pip / "__main__.py").write_text("print('offline pip process stdout')\n", encoding="ascii")
        (upstream / "tools" / "selfcheck.py").write_text("print('offline selfcheck')\n", encoding="ascii")
        subprocess.run(["git", "commit", "-am", "mock selfcheck"], cwd=upstream, env=env, check=True, capture_output=True)
        ps = r"""
            $ProgressPreference = 'SilentlyContinue'
            function Invoke-RestMethod { @{ status='ok'; schema=12; db=(Join-Path $env:HERMES_HOME 'eventmem\events.db') } }
            function Get-CimInstance { }
            function schtasks { & $env:ComSpec /c 'exit 0' }
            (Get-Content -Raw $env:EVENTMEM_TEST_INSTALLER) | Invoke-Expression
        """
        command = ["powershell", "-NoProfile", "-NonInteractive", "-EncodedCommand",
                   base64.b64encode(ps.encode("utf-16-le")).decode("ascii")]

        def run():
            proc = subprocess.run(command, cwd=root, env=env, capture_output=True, timeout=45)
            output = (proc.stdout + proc.stderr).decode("utf-8", errors="replace")
            check_eq(proc.returncode, 0, output)
            check("Service URL: http://127.0.0.1:9123" in output and "offline selfcheck" in output, output)
            return output

        check("cloning eventmem" in run(), "outside the repository, IEX clones the source")
        marker = upstream / "MARKER.txt"
        marker.write_text("v2\n", encoding="ascii")
        subprocess.run(["git", "commit", "-am", "v2"], cwd=upstream, env=env, check=True, capture_output=True)
        check("fast-forward" in run(), "second invocation fast-forwards a clean checkout")
        check_eq((app / "MARKER.txt").read_text(encoding="ascii").strip(), "v2", "updated marker")
        (app / "MARKER.txt").write_text("local\n", encoding="ascii")
        check("dirty checkout" in run(), "does not overwrite user edits")
        check_eq((app / "MARKER.txt").read_text(encoding="ascii").strip(), "local", "preserved marker")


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
