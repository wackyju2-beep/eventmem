"""Offline daemon lifecycle tests; subprocesses use only disposable ports and roots."""
import contextlib
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

CORE = Path(__file__).resolve().parents[1] / 'core'
sys.path.insert(0, str(CORE))
from eventmem_core import daemon as mod, runtime
from eventmem_core.settings import CoreSettings


def request(port, route='health', method='GET', *, token='', origin=''):
    headers = {}
    if token:
        headers['Authorization'] = f'Bearer {token}'
    if origin:
        headers['Origin'] = origin
    req = urllib.request.Request(f'http://127.0.0.1:{port}/api/{route}',
        method=method, headers=headers, data=b'{}' if method == 'POST' else None)
    try:
        with urllib.request.urlopen(req, timeout=2) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as exc:
        with exc:
            return exc.code, json.load(exc)


@contextlib.contextmanager
def isolated_daemon(root, args=(), *, env_idle=None):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    env = dict(os.environ, PYTHONPATH=str(CORE))
    for key in ['EVENTMEM_IDLE_TIMEOUT', 'EVENTMEM_DAEMON_TOKEN', 'EVENTMEM_DAEMON_TOKEN_FILE']:
        env.pop(key, None)
    if env_idle is not None:
        env['EVENTMEM_IDLE_TIMEOUT'] = env_idle
    proc = subprocess.Popen([sys.executable, '-m', 'eventmem_core.daemon',
                             '--root', str(root), '--db', str(root / 'events.db'),
                             '--host', '127.0.0.1', '--port', str(port), *args],
                            env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    try:
        deadline = time.monotonic() + 15
        while proc.poll() is None and time.monotonic() < deadline:
            try:
                code, health = request(port)
                if code == 200:
                    break
            except OSError:
                pass
            time.sleep(0.03)
        else:
            raise AssertionError('isolated daemon did not become ready')
        assert health['service'] == 'eventmem-daemon'
        yield proc, port
    finally:
        if proc.poll() is None:
            proc.terminate()
        output, _ = proc.communicate(timeout=10)
        if sys.exc_info()[0] is not None:
            print(output.decode(errors='replace'))


def test_idle_exits_and_releases_lock_after_last_valid_health(tmp_path):
    with isolated_daemon(tmp_path, ['--idle-timeout', '2']) as (proc, port):
        assert request(port, 'status')[1]['lifecycle'] == {'mode': 'on-demand', 'idle_timeout': 2}
        first = time.monotonic()
        # Heartbeats span more than a full idle window; unknown routes must not count.
        while time.monotonic() - first < 2.1:
            assert request(port)[1]['lifecycle']['idle_timeout'] == 2
            time.sleep(0.15)
        post_heartbeat = time.monotonic()
        while proc.poll() is None and time.monotonic() - post_heartbeat < 5:
            try:
                assert request(port, 'nonexistent')[0] in (404, 503)
            except OSError:
                pass
            time.sleep(0.12)
        assert proc.wait(timeout=3) == 0
        assert time.monotonic() - post_heartbeat >= 1.5
    lock = mod.acquire_lock(str(tmp_path / 'events.db.daemon.lock'))
    assert lock is not None
    if lock is not mod.NO_GUARD:
        os.close(lock)


def test_shutdown_requires_auth_and_origin_and_drains_default_persistent_process(tmp_path):
    with isolated_daemon(tmp_path, ['--token', 'test-only-token']) as (proc, port):
        status, health = request(port)
        assert status == 200 and 'pid' not in health
        assert health['lifecycle'] == {'mode': 'persistent', 'idle_timeout': 0}
        assert request(port, 'shutdown', 'POST')[0] == 401
        assert request(port, 'shutdown', 'POST', token='test-only-token', origin='https://foreign.example')[0] == 403
        assert request(port, 'status', token='test-only-token')[1]['lifecycle'] == health['lifecycle']
        assert proc.poll() is None
        assert request(port, 'shutdown', 'POST', token='test-only-token', origin=f'http://127.0.0.1:{port}') == (200, {'ok': True, 'stopping': True})
        assert proc.wait(timeout=5) == 0


def test_abandoned_http_connection_does_not_block_shutdown(tmp_path):
    d = mod.Daemon(CoreSettings(db_path=str(tmp_path / 'events.db')))
    with patch.object(mod._Handler, 'timeout', 0.3):
        with mod.make_server(d, '127.0.0.1', 0) as server:
            port = server.server_address[1]
            thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.01})
            thread.start()
            try:
                with socket.create_connection(('127.0.0.1', port), timeout=2) as stalled:
                    stalled.sendall(b'GET /api/health HTTP/1.0\r\n')  # no terminating blank line
                    assert request(port, 'shutdown', 'POST') == (200, {'ok': True, 'stopping': True})
                    assert d._stop.wait(1)
                    # The handler closes the abandoned socket rather than keeping it until process exit.
                    assert stalled.recv(1) == b''
            finally:
                server.shutdown()
                thread.join(2)


def test_timeout_config_cli_over_environment(tmp_path):
    for argv, env_idle, expected in [([], '120', 120), (['--idle-timeout', '0'], '120', 0), (['--idle-timeout', '600'], 'invalid-env', 600)]:
        with patch.dict(os.environ, {'EVENTMEM_IDLE_TIMEOUT': env_idle}), patch.object(mod, 'serve') as serve:
            assert mod.main(['--root', str(tmp_path), *argv]) == 0
            running, = serve.call_args.args
            assert running.idle_timeout == expected
    try:
        mod.main(['--root', str(tmp_path), '--idle-timeout', '-1'])
    except SystemExit as exc:
        assert exc.code == 2
    else:
        raise AssertionError('negative timeout must be rejected')


def test_idle_guard_waits_for_running_pass_install_and_requests(tmp_path):
    settings = CoreSettings(db_path=str(tmp_path / 'events.db'))
    d = mod.Daemon(settings, idle_timeout=600)
    d._last_activity -= 601
    passed, release = threading.Event(), threading.Event()

    def pass_work(*args, **kwargs):
        passed.set()
        assert release.wait(5)
        return {'skipped': 'idle'}

    with patch.object(mod.W, 'run_once', pass_work):
        worker = threading.Thread(target=d.run_pass)
        worker.start()
        try:
            assert passed.wait(3)
            assert not d._stop_if_idle()
        finally:
            release.set()
            worker.join(5)
    assert not worker.is_alive()

    # state flips inside the install lock, as it does from the HTTP thread.
    with d._job_lock:
        d._job['state'] = 'running'
    assert not d._stop_if_idle()
    with d._job_lock:
        d._job['state'] = 'done'

    assert not d._begin_request(lifecycle_request=False)
    assert not d._stop_if_idle()
    d._end_request(valid=False)
    assert d._stop_if_idle()
    assert d._stop.is_set()
    assert d.run_pass() == {'skipped': 'stopping'}
    assert d._begin_request(lifecycle_request=False) == 'shutdown in progress'

    always_on = mod.Daemon(settings)
    always_on._last_activity -= 86400
    assert not always_on._stop_if_idle()
    assert not always_on._stop.is_set()


def test_owned_process_cleanup_never_targets_unowned_pack_state(tmp_path):
    from eventmem_core.packs import Pack

    owned_dir, foreign_dir = tmp_path / 'owned', tmp_path / 'foreign'
    owned_dir.mkdir()
    foreign_dir.mkdir()
    own = Pack(name='owned', path=str(owned_dir), kind='self', protocol='systemone')
    foreign = Pack(name='foreign', path=str(foreign_dir), kind='self', protocol='systemone')
    with patch.object(runtime, '_CHILDREN', {}):
        child = runtime._popen([sys.executable, '-c', 'import time; time.sleep(120)'], own,
                               owned_dir / 'runtime.log')
        runtime.write_state(own, {'pid': child.pid})
        runtime.write_state(foreign, {'pid': os.getpid()})
        try:
            runtime.stop_children()
            assert child.wait(timeout=5) is not None
            assert runtime.read_state(own) is None
            assert runtime.read_state(foreign) == {'pid': os.getpid()}
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=5)


def test_shutdown_stops_only_own_eventmem_unit_without_disabling_it(tmp_path):
    with patch.object(mod.sys, 'platform', 'linux'), patch.dict(os.environ, {'INVOCATION_ID': 'test'}), \
            patch.object(mod.os, 'getuid', create=True, return_value=1234), \
            patch.object(mod.Path, 'read_text') as groups, patch.object(mod.subprocess, 'run') as run:
        groups.return_value = '0::/user.slice/user-1234.slice/user@1234.service/app.slice/dsh-web.service\n'
        mod._stop_own_user_unit()
        run.assert_not_called()
        groups.return_value = '0::/system.slice/eventmem-worker.service\n'
        mod._stop_own_user_unit()
        run.assert_not_called()
        groups.return_value = '0::/user.slice/user-1234.slice/user@1234.service/app.slice/eventmem-worker.service\n'
        mod._stop_own_user_unit()
        run.assert_called_once_with(['systemctl', '--user', '--no-block', 'stop', 'eventmem-worker.service'],
                                    check=True, timeout=5)


if __name__ == '__main__':
    for name, fn in list(globals().items()):
        if name.startswith('test_') and callable(fn):
            with tempfile.TemporaryDirectory(prefix='eventmem-lifecycle-') as tmp:
                fn(Path(tmp))
            print('PASS', name)
