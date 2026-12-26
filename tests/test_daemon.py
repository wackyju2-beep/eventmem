#!/usr/bin/env python3
"""eventmem P2 tests — the daemon: single instance, HTTP management, process supervision.

Run directly:  <python> tests/test_daemon.py

The daemon runs for real in these tests (a real ``ThreadingHTTPServer`` on port 0, real
HTTP calls) and so does the supervised process (a tiny python http server written to a temp
dir).  Nothing is mocked except ``runtime.start`` in the one test that is about *which*
packs we are willing to start.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import traceback
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
CORE = REPO / "core"
if str(CORE) not in sys.path:
    sys.path.insert(0, str(CORE))

os.environ.setdefault("EVENTMEM_LANG", "zh")

import eventmem_core.daemon as daemon_mod  # noqa: E402
import eventmem_core.decision as decision  # noqa: E402
import eventmem_core.packs as packs  # noqa: E402
import eventmem_core.runtime as runtime  # noqa: E402
import eventmem_core.worker as worker  # noqa: E402
from eventmem_core.schema import SCHEMA_VERSION  # noqa: E402
from eventmem_core.settings import CoreSettings, DecisionPolicy  # noqa: E402
from eventmem_core.store import Store  # noqa: E402

CASES: list = []

FAKE_SERVER = '''\
import http.server, sys
port = int(sys.argv[sys.argv.index("--port") + 1])
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        body = b'{"status":"ok"}'
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def log_message(self, *a):
        pass
http.server.HTTPServer(("127.0.0.1", port), H).serve_forever()
'''


def case(fn):
    CASES.append(fn)
    return fn


class Skip(Exception):
    """Raised by a case this platform cannot exercise; counted apart from PASS/FAIL."""


def check(cond, msg):
    if not cond:
        raise AssertionError(msg)


def check_eq(got, want, msg):
    if got != want:
        raise AssertionError(f"{msg}: got {got!r}, want {want!r}")


# --------------------------------------------------------------------------- helpers

def fresh_db() -> str:
    fd, path = tempfile.mkstemp(suffix=".db")
    os.close(fd)
    os.unlink(path)  # Store() creates it
    return path


def remove(path: str) -> None:
    """Clean-up that tolerates a db that was never opened — and Windows' open handles.

    On Windows the daemon's own ``sqlite3`` handle outlives the test (the store is closed
    when the instance is collected), so ``unlink`` can fail with WinError 32 for a moment.
    """
    for _ in range(5):
        try:
            os.unlink(path)
            return
        except FileNotFoundError:
            return
        except PermissionError:
            time.sleep(0.2)


def settings_for(db: str, *, packs_dir: str = "", backends: tuple = (),
                 url: str = "") -> CoreSettings:
    from dataclasses import replace

    return replace(
        CoreSettings(db_path=db),
        decision=replace(DecisionPolicy(), url=url, packs_dir=packs_dir, backends=backends),
    )


def make_pack(root: Path, name: str, body: str) -> Path:
    folder = root / name
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "config.yaml").write_text(body, encoding="utf-8")
    return folder


class running_server:
    """Start a daemon's HTTP server on an ephemeral port for one test."""

    def __init__(self, daemon):
        self.daemon = daemon
        self.server = None
        self.thread = None

    def __enter__(self):
        self.server = daemon_mod.make_server(self.daemon, "127.0.0.1", 0)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        time.sleep(0.05)
        return self

    @property
    def port(self) -> int:
        return int(self.server.server_address[1])

    def request(self, path: str, *, method: str = "GET", body=None, headers=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        all_headers = dict(headers or {})
        if data is not None and "Content-Type" not in all_headers:
            all_headers["Content-Type"] = "application/json"
        request = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}",
                                         data=data, method=method, headers=all_headers)
        try:
            with urllib.request.urlopen(request, timeout=5) as resp:
                return resp.status, json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:  # 4xx/5xx come back as an exception
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def __exit__(self, *exc):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)
        return False


# --------------------------------------------------------------------------- lock

@case
def test_one_daemon_per_database():
    tmp = tempfile.mkdtemp(prefix="eventmem-lock-")
    try:
        path = os.path.join(tmp, "events.db.daemon.lock")
        Path(path).write_text("9" * 100, encoding="ascii")
        first = daemon_mod.acquire_lock(path)
        check(first is not None and first is not daemon_mod.NO_GUARD, "first lock")
        try:
            os.lseek(first, 0, os.SEEK_SET)
            check_eq(os.read(first, 1000), str(os.getpid()).encode(), "PID overwrites stale bytes")
            code = (f"import sys; sys.path.insert(0, {str(CORE)!r}); "
                    "from eventmem_core.daemon import acquire_lock; "
                    f"print('held' if acquire_lock({path!r}) is None else 'acquired')")
            child = subprocess.run([sys.executable, "-c", code], text=True,
                                   capture_output=True, timeout=15, check=True)
            check_eq(child.stdout.strip(), "held", "another process must not acquire the lock")
        finally:
            os.close(first)
        second = daemon_mod.acquire_lock(path)
        check(second is not None and second is not daemon_mod.NO_GUARD,
              "the lock is released when the fd closes")
        os.close(second)
    finally:
        import shutil

        shutil.rmtree(tmp, ignore_errors=True)


@case
def test_no_lock_backend_is_not_the_same_as_locked():
    """An unsupported platform must not be mistaken for an already-held lock."""
    import builtins

    real_import = builtins.__import__

    def fake_import(name, *args, **kwargs):
        if name in ("fcntl", "msvcrt"):
            raise ImportError("no file locking on this platform")
        return real_import(name, *args, **kwargs)

    tmp = tempfile.mkdtemp(prefix="eventmem-nolock-")
    try:
        builtins.__import__ = fake_import
        try:
            got = daemon_mod.acquire_lock(os.path.join(tmp, "events.db.daemon.lock"))
        finally:
            builtins.__import__ = real_import
        check(got is daemon_mod.NO_GUARD, f"got {got!r}, want NO_GUARD")
        check(got is not None, "and main() must not read it as 'already held'")
    finally:
        import shutil

        shutil.rmtree(tmp, ignore_errors=True)


# --------------------------------------------------------------------------- http api

@case
def test_health_and_status_endpoints():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            status, body = api.request("/api/health")
            check_eq(status, 200, "health status")
            check_eq(body["status"], "ok", "health body")
            check_eq(body["db"], db, "db path echoed")
            check_eq(body["schema"], SCHEMA_VERSION, "schema version")

            status, body = api.request("/api/status")
            check_eq(status, 200, "status code")
            check("cursor" in body and "runs" in body, f"status shape: {sorted(body)}")
    finally:
        remove(db)


@case
def test_health_names_the_service_and_database():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            status, body = api.request("/api/health")
            check_eq(status, 200, "health status")
            check_eq(body["service"], daemon_mod.SERVICE_ID, "service id")
            check_eq(body["api"], daemon_mod.API_VERSION, "data-plane protocol")
            check_eq(body["db_id"], daemon_mod.db_identity(db), "stable database id")
            check_eq(body["auth"], "none", "no token configured")
    finally:
        remove(db)


@case
def test_token_protects_every_api_route_but_health():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db), api_token="s3cret")
        with running_server(daemon) as api:
            auth = {"Authorization": "Bearer s3cret"}
            status, body = api.request("/api/health")
            check_eq(status, 200, "health stays public")
            check_eq(body["service"], daemon_mod.SERVICE_ID, "identity still exposed")
            check_eq(body["auth"], "token", "health says a token is required")
            check("db" not in body and "pid" not in body,
                  f"unauthenticated health must not leak paths/pids: {sorted(body)}")

            for path in ("/api/status", "/api/stats", "/api/config", "/api/logs",
                         "/api/mem/projects"):
                check_eq(api.request(path)[0], 401, f"{path} without token")
            for encoded in ("/%61pi/shutdown", "/a%70i/edges/clear"):
                check_eq(api.request(encoded, method="POST", body={})[0], 401,
                         f"{encoded} must not bypass token auth")
            check_eq(daemon.route("POST", ["api", "shutdown"], {}, authorized=False)[0],
                     401, "Daemon.route enforces authorized directly")
            check_eq(api.request("/api/status", headers={"Authorization": "Bearer wrong"})[0],
                     401, "wrong token")
            check_eq(api.request("/api/status", headers=auth)[0], 200, "right token")
            status, body = api.request("/api/health", headers=auth)
            check_eq(body["db"], db, "authorized health carries the db path")
    finally:
        remove(db)


@case
def test_cross_origin_post_is_rejected():
    """A malicious page must not drive a loopback daemon through a form POST."""
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            status, body = api.request("/api/pause", method="POST", body={},
                                       headers={"Origin": "https://evil.example"})
            check_eq(status, 403, "cross-origin write")
            check("cross-origin" in body["error"], body)
            status, _ = api.request("/api/pause", method="POST", body={},
                                    headers={"Origin": f"http://127.0.0.1:{api.port}"})
            check_eq(status, 200, "same-origin write")
            check_eq(api.request("/api/pause", method="POST", body={})[0], 200,
                     "non-browser client without Origin")
            # DNS rebinding: non-loopback Host must be rejected on unauthenticated loopback daemon.
            status, body = api.request("/api/status", method="GET",
                                       headers={"Host": f"evil.com:{api.port}"})
            check_eq(status, 403, "dns rebinding GET Host")
            status, body = api.request(
                "/api/pause", method="POST", body={},
                headers={"Host": f"evil.com:{api.port}", "Origin": f"http://evil.com:{api.port}"},
            )
            check_eq(status, 403, "dns rebinding POST Host+Origin")
            check_eq(api.request("/api/status", method="GET",
                                 headers={"Host": f"localhost:{api.port}"})[0], 200,
                     "localhost Host allowed")
            # Path traversal in pack save/delete must be rejected with 400.
            check_eq(api.request("/api/packs/..%2F..%2Fx/delete", method="POST", body={})[0], 400,
                     "pack traversal delete rejected")
            check_eq(api.request("/api/packs/..%2F..%2Fx/config", method="POST", body={})[0], 400,
                     "pack traversal save rejected")
            # Oversized Content-Length returns 413 cleanly.
            import http.client
            conn = http.client.HTTPConnection("127.0.0.1", api.port, timeout=5)
            conn.putrequest("POST", "/api/pause")
            conn.putheader("Content-Type", "application/json")
            conn.putheader("Content-Length", str(32 * 1024 * 1024))
            conn.endheaders()
            resp = conn.getresponse()
            check_eq(resp.status, 413, "oversized body rejected with 413")
            conn.close()
    finally:
        remove(db)


@case
def test_non_loopback_bind_requires_a_token():
    db = fresh_db()
    try:
        try:
            daemon_mod.main(["--db", db, "--host", "0.0.0.0"])
        except SystemExit as exc:
            check_eq(exc.code, 2, "argparse rejects an exposed daemon without a token")
        else:
            raise AssertionError("a non-loopback bind without a token must not start")
        check(daemon_mod.is_loopback_host("127.0.0.1"), "IPv4 loopback")
        check(daemon_mod.is_loopback_host("::1"), "IPv6 loopback")
        check(daemon_mod.is_loopback_host("localhost"), "localhost")
        check(not daemon_mod.is_loopback_host("0.0.0.0"), "all interfaces")
        check(not daemon_mod.is_loopback_host("10.0.0.5"), "LAN address")
    finally:
        remove(db)


@case
def test_token_file_reader_strips_bom_and_newline():
    import tempfile

    fd, path = tempfile.mkstemp(prefix="eventmem-token-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write("\ufefffile-secret\r\n")
        check_eq(daemon_mod.read_token_file(path), "file-secret", "token file")
    finally:
        remove(path)


@case
def test_unknown_route_is_404():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            check_eq(api.request("/api/nope")[0], 404, "unknown path")
            check_eq(api.request("/api/status", method="POST")[0], 404, "wrong method")
    finally:
        remove(db)


@case
def test_data_plane_shares_the_database_over_http():
    """数据面 = EventMem 的 REST 镜像：另一台机器上的宿主读写同一份库（库文件不动）。"""
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            status, body = api.request("/api/mem/projects")
            check_eq(status, 200, "空库也要 200")
            check_eq(body["projects"], [], "还没有项目")

            status, body = api.request("/api/mem/projects", method="POST",
                                       body={"name": "小主机"})
            check_eq(status, 200, "建项目")
            check_eq(body["project"]["name"], "小主机", "项目名")

            status, body = api.request("/api/mem/events", method="POST", body={
                "kind": "结果", "text": "远端宿主写的第一条", "project": "小主机",
                "session": "dsh:s1", "agent": "dsh", "user_cue": "测试远端写入锚点"})
            check_eq(status, 200, "写事件")
            check_eq(body["agent"], "dsh", "回来时带上来源")
            eid = body["id"]

            status, body = api.request(f"/api/mem/events/{eid}")
            check_eq(status, 200, "读事件")
            check_eq(body["text"], "远端宿主写的第一条", "正文")
            check_eq(body["agent"], "dsh", "来源跟着事件走")
            check_eq(body["user_cue"], "测试远端写入锚点", "user_cue 落库并回显")

            # 同一会话第二次召回只给指针；reset 之后恢复完整块
            status, first = api.request("/api/mem/recall", method="POST",
                                        body={"query": "远端宿主", "session": "dsh:s1"})
            check(first["count"] >= 1, f"第一次召回: {first}")
            check("问：测试远端写入锚点｜远端宿主写的第一条" in first["block"], f"召回渲染 user_cue: {first}")
            check(first["hint"].startswith("[eventmem]"), f"项目候选单独回: {first}")
            status, second = api.request("/api/mem/recall", method="POST",
                                         body={"query": "远端宿主", "session": "dsh:s1"})
            check("同上文" in second["block"], f"第二次应只给指针: {second}")
            check_eq(second["hint"], "", "同一会话重复召回不重发项目候选")
            status, again = api.request("/api/mem/recall", method="POST",
                                        body={"query": "远端宿主", "session": "dsh:s1",
                                              "reset": True})
            check("同上文" not in again["block"], f"reset 后恢复完整块: {again}")
            check(again["hint"].startswith("[eventmem]"), f"reset 后恢复项目候选: {again}")

            # 不带 session = 无状态，每次都完整给
            status, stateless = api.request("/api/mem/recall", method="POST",
                                            body={"query": "远端宿主"})
            check_eq(stateless["stateless"], True, "标了无状态")
            status, stateless_again = api.request(
                "/api/mem/recall", method="POST", body={"query": "远端宿主"})
            check_eq(stateless_again["stateless"], True, "无 session 仍标无状态")
            check_eq(stateless_again["block"], stateless["block"],
                     "无 session 连续调用每次都完整返回，不共享已展示状态")
            check_eq(stateless_again["hint"], stateless["hint"],
                     "无 session 连续调用每次都返回项目候选")

            status, body = api.request("/api/mem/neighbors", method="POST",
                                       body={"event_id": eid})
            check_eq(status, 200, "邻居")
            check(body["found"], f"邻居块: {body}")

            # A manually dated event keeps its timestamp and reseats link candidates.
            status, dated = api.request("/api/mem/events", method="POST", body={
                "kind": "决定", "text": "手工补记", "project": "小主机", "ts": 1700000000})
            check_eq(status, 200, "指定时间创建")
            record = daemon.mem().store.get_event(dated['id'])
            check_eq(record["ts"], 1700000000, "指定时间保留")
            check_eq(float(daemon.mem().store.get_meta("reseat_since_ts")), 1699999999, "旧事件参与连边")
            status, bad_ts = api.request("/api/mem/events", method="POST", body={
                "kind": "决定", "text": "invalid", "ts": "NaN"})
            check_eq(status, 400, "非有限时间拒绝")

            # 坏输入一律 400/404，不能 500
            status, body = api.request("/api/mem/events", method="POST",
                                       body={"kind": "结果", "text": "x",
                                             "project": "没有这个项目"})
            check_eq(status, 400, "未知项目 400")
            check("UnknownProject" in body["error"], body)
            status, body = api.request("/api/mem/events", method="POST",
                                       body={"text": "缺 kind"})
            check_eq(status, 400, "缺字段 400")
            status, body = api.request("/api/mem/events/9999")
            check_eq(status, 404, "不存在的事件 404")

            status, body = api.request(f"/api/mem/events/{eid}/forget", method="POST")
            check_eq(body["removed"], True, "删掉")
            status, body = api.request(f"/api/mem/events/{eid}")
            check_eq(status, 404, "删完就查不到")
    finally:
        remove(db)


@case
def test_data_plane_links_validate_and_write_real_edges():
    db = fresh_db()
    daemon = daemon_mod.Daemon(settings_for(db))
    try:
        with running_server(daemon) as api:
            def post(body):
                return api.request("/api/mem/links", method="POST", body=body)

            old = api.request("/api/mem/events", method="POST",
                              body={"kind": "结果", "text": "old"})[1]["id"]
            new = api.request("/api/mem/events", method="POST",
                              body={"kind": "结果", "text": "new"})[1]["id"]
            status, out = post({"src": new, "dst": old, "rel": "因为", "conf": 0.8})
            check_eq((status, out), (200, {"ok": True}), "link write succeeds")
            edges = daemon.mem().store.edges_from(new)
            check_eq([(e["src"], e["dst"], e["rel"], e["conf"], e["decided_by"])
                      for e in edges], [(new, old, "因为", 0.8, "llm_batch")], "edge persisted")
            status, out = post({"src": new, "dst": old, "rel": "细化"})
            check_eq(status, 200, "default confidence")
            edges = daemon.mem().store.edges_from(new)
            check_eq(next(e["conf"] for e in edges if e["rel"] == "细化"), 1.0, "default is 1")
            bad = [
                {"src": True, "dst": old, "rel": "因为"},
                {"src": new, "dst": 0, "rel": "因为"},
                {"src": new, "dst": old, "rel": "bad"},
                {"src": new, "dst": old, "rel": "因为", "conf": -0.1},
                {"src": new, "dst": old, "rel": "因为", "conf": 1.1},
                {"src": new, "dst": old, "rel": "因为", "conf": True},
                {"src": new, "dst": old, "rel": "因为", "conf": "0.8"},
                {"src": old, "dst": new, "rel": "因为"},
                {"src": new, "dst": new, "rel": "因为"},
                {"src": new, "dst": 999999, "rel": "因为"},
                {"src": 999999, "dst": old, "rel": "因为"},
            ]
            for item in bad:
                status, error = post(item)
                check(status in (400, 404) and error.get("error"), f"invalid link {item}: {error}")
            check_eq(len(daemon.mem().store.edges_from(new)), 2, "invalid edges never written")
    finally:
        daemon.close_mem()
        remove(db)


@case
def test_session_project_stickiness_survives_a_restart():
    """会话粘性必须落库：宿主进程重启后，同一会话的后半段还得回到同一个项目。"""
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            api.request("/api/mem/projects", method="POST", body={"name": "小主机"})

            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1"})
            check_eq(status, 200, "没有粘性也要 200")
            check_eq(body["project"], "", "新会话还没有项目")

            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1", "project": "小主机"})
            check_eq(status, 200, "写粘性")
            check_eq(body["project"], "小主机", "回显写入值")

            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1"})
            check_eq(body["project"], "小主机", "读回来还是它")

            # 换一个 daemon 实例（= 宿主/daemon 重启）仍然读得到：数据在表里，不在内存里
            with Store(db) as store:
                row = store.get_session_project("dsh:s1")
                check_eq((row or {}).get("project"), "小主机", "落的是 session_project 表")

            # 别的会话不受影响
            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s2"})
            check_eq(body["project"], "", "别的会话是空的")

            # 清掉：null / "" / unfiled 都算「没有项目」
            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1", "project": None})
            check_eq(body["project"], "", "清掉之后为空")
            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1"})
            check_eq(body["project"], "", "读回来也是空")

            # 坏输入 400
            status, body = api.request("/api/mem/session/project", method="POST",
                                       body={"session": "dsh:s1", "project": "没有这个项目"})
            check_eq(status, 400, "未知项目 400")
            status, body = api.request("/api/mem/session/project", method="POST", body={})
            check_eq(status, 400, "缺 session 400")
    finally:
        remove(db)


@case
def test_run_once_is_409_while_a_pass_is_running():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        check(daemon._pass_lock.acquire(blocking=False), "hold the pass lock")
        try:
            with running_server(daemon) as api:
                status, body = api.request("/api/run-once", method="POST")
            check_eq(status, 409, "busy")
            check_eq(body["skipped"], "busy", "reason")
        finally:
            daemon._pass_lock.release()
    finally:
        remove(db)


@case
def test_run_once_on_an_idle_db_does_nothing():
    db = fresh_db()
    try:
        daemon = daemon_mod.Daemon(settings_for(db))
        with running_server(daemon) as api:
            status, body = api.request("/api/run-once", method="POST")
        check_eq(status, 200, "ok")
        check_eq(body["skipped"], "idle", "no events -> idle")
        check_eq([r["skipped"] for r in daemon._runs], ["idle"], "the run is remembered")
    finally:
        remove(db)


@case
def test_backends_listing_shows_process_state():
    root = Path(tempfile.mkdtemp(prefix="eventmem-daemon-packs-"))
    db = fresh_db()
    try:
        make_pack(root, "local-judge", "protocol: systemone\nweights: model.gguf\nport: 0\n")
        make_pack(root, "lmstudio",
                  "protocol: systemone\nmodel: lev\nbase_url: http://127.0.0.1:1234\n"
                  "external: true\n")
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root), backends=("local-judge",)))
        with running_server(daemon) as api:
            status, body = api.request("/api/backends")
        check_eq(status, 200, "ok")
        by_name = {entry["name"]: entry for entry in body["backends"]}
        check_eq(sorted(by_name), ["lmstudio", "local-judge"], "both packs listed")
        check_eq(by_name["local-judge"]["running"], False, "nothing started yet")
        check_eq(by_name["local-judge"]["in_chain"], True, "listed in decision.backends")
        check_eq(by_name["lmstudio"]["in_chain"], False, "not in the chain")
        check_eq(by_name["lmstudio"]["running"], None, "external is not ours to run")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_probe_says_not_running_instead_of_failing():
    root = Path(tempfile.mkdtemp(prefix="eventmem-probe-"))
    db = fresh_db()
    try:
        make_pack(root, "local-judge", "protocol: systemone\nweights: model.gguf\n")
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root), backends=("local-judge",)))
        with running_server(daemon) as api:
            status, body = api.request("/api/backends/local-judge/probe", method="POST")
            check_eq(status, 200, "probe is not an error")
            check_eq(body["ok"], False, "not up")
            check_eq(body["reason"], "not-running", "and it says why")
            check_eq(api.request("/api/backends/ghost/probe", method="POST")[0], 404, "unknown")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_only_self_packs_can_be_started_or_stopped():
    root = Path(tempfile.mkdtemp(prefix="eventmem-start-"))
    db = fresh_db()
    try:
        make_pack(root, "lmstudio",
                  "protocol: systemone\nmodel: lev\nbase_url: http://127.0.0.1:1234\n"
                  "external: true\n")
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root)))
        with running_server(daemon) as api:
            check_eq(api.request("/api/backends/lmstudio/start", method="POST")[0], 400,
                     "someone else's server is not ours to launch")
            check_eq(api.request("/api/backends/lmstudio/stop", method="POST")[0], 400,
                     "nor to stop")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


# --------------------------------------------------------------------------- runtime

@case
def test_runtime_starts_waits_and_stops_a_real_process():
    root = Path(tempfile.mkdtemp(prefix="eventmem-runtime-"))
    try:
        script = root / "fake_server.py"
        script.write_text(FAKE_SERVER, encoding="utf-8")
        port = runtime.free_port()
        folder = make_pack(root, "selfie",
                           "protocol: systemone\nweights: model.gguf\n"
                           f"port: {port}\n"
                           f"launch: {sys.executable} {script}\n"
                           "args: [--port, '{port}']\n")
        (folder / "model.gguf").write_bytes(b"x")
        pack = packs.load_pack(folder)

        state = runtime.start(pack, probe=lambda: _probe_port(port), timeout=15)
        check(runtime.alive(state["pid"]), "process is alive")
        check_eq(state["port"], port, "the configured port is used")
        check(runtime.state_path(pack).exists(), ".runtime.json written")
        check_eq(runtime.read_state(pack)["pid"], state["pid"], "state round-trips")

        check_eq(runtime.stop(pack), True, "stop reports success")
        time.sleep(0.3)
        check_eq(runtime.alive(state["pid"]), False, "process is gone")
        check_eq(runtime.read_state(pack), None, "state cleared")
        check_eq(runtime.stop(pack), False, "stopping nothing is not an error")
    finally:
        import shutil

        shutil.rmtree(root, ignore_errors=True)


def _probe_port(port: int) -> bool:
    if not port:
        return False
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=1) as resp:
            return resp.status == 200
    except Exception:  # noqa: BLE001 - not up yet
        return False


@case
def test_runtime_auto_without_a_binary_explains_what_to_do():
    root = Path(tempfile.mkdtemp(prefix="eventmem-auto-"))
    try:
        folder = make_pack(root, "local-judge", "protocol: systemone\nweights: model.gguf\n")
        (folder / "model.gguf").write_bytes(b"x")
        pack = packs.load_pack(folder)
        seen = ""
        try:
            runtime.resolve_command(pack, 1234)
        except RuntimeError as exc:
            seen = str(exc)
        check("EVENTMEM_LLAMA_SERVER" in seen, f"says what to set: {seen!r}")
        check("P3" in seen, "and that the downloader is not built yet")
    finally:
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_runtime_resolves_port_and_weights_placeholders():
    root = Path(tempfile.mkdtemp(prefix="eventmem-args-"))
    try:
        folder = make_pack(root, "x", "protocol: systemone\nweights: model.gguf\n"
                                     "launch: my-server\n"
                                     "args: [-m, '{weights}', --port, '{port}', --dir, '{dir}']\n")
        pack = packs.load_pack(folder)
        command = runtime.resolve_command(pack, 18090)
        check_eq(command[0], "my-server", "binary")
        check_eq(command[1:3], ["-m", str(folder / "model.gguf")], "weights substituted")
        check("18090" in command, "port substituted")
        check(str(folder) in command, "dir substituted")
    finally:
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_from_pack_finds_the_running_self_pack():
    root = Path(tempfile.mkdtemp(prefix="eventmem-frompack-"))
    try:
        folder = make_pack(root, "selfie", "protocol: systemone\nweights: model.gguf\n")
        (folder / "model.gguf").write_bytes(b"x")
        pack = packs.load_pack(folder)

        check_eq(decision.from_pack(pack), None, "not running -> not in the chain")

        runtime.write_state(pack, {"pid": os.getpid(), "port": 45678, "started": time.time(),
                                   "command": ["x"]})
        provider = decision.from_pack(pack)
        check(provider is not None, "running -> provider")
        check_eq(provider.endpoint.base_url, "http://127.0.0.1:45678", "url from the state file")

        runtime.write_state(pack, {"pid": 999_999_999, "port": 45678, "started": 0,
                                   "command": ["x"]})
        check_eq(decision.from_pack(pack), None, "dead pid -> not in the chain")
    finally:
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_prepare_only_touches_packs_in_the_chain():
    root = Path(tempfile.mkdtemp(prefix="eventmem-prepare-"))
    db = fresh_db()
    try:
        for name in ("listed", "unlisted"):
            folder = make_pack(root, name, "protocol: systemone\nweights: model.gguf\n")
            (folder / "model.gguf").write_bytes(b"x")
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root), backends=("listed",)))

        started: list[str] = []
        original = runtime.start
        runtime.start = lambda pack, **kw: started.append(pack.name) or {}
        try:
            daemon.prepare(daemon.settings)
        finally:
            runtime.start = original
        check_eq(started, ["listed"], "only the pack named in decision.backends is launched")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_prepare_starts_the_chain_head_and_stops_there():
    root = Path(tempfile.mkdtemp(prefix="eventmem-prepare-order-"))
    db = fresh_db()
    try:
        for name in ("aaa", "zzz"):
            folder = make_pack(root, name, "protocol: systemone\nweights: model.gguf\n")
            (folder / "model.gguf").write_bytes(b"x")
        # Discovery order would start "aaa" first; the chain puts "zzz" at the head.
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root), backends=("zzz", "aaa")))

        started: list[str] = []
        original = runtime.start
        runtime.start = lambda pack, **kw: started.append(pack.name) or {}
        try:
            daemon.prepare(daemon.settings)
        finally:
            runtime.start = original
        check_eq(started, ["zzz"], "only the chain head is warmed; warming the rest loads models the pass never asks")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


@case
def test_prepare_falls_through_when_the_head_refuses_to_start():
    root = Path(tempfile.mkdtemp(prefix="eventmem-prepare-fall-"))
    db = fresh_db()
    try:
        for name in ("aaa", "zzz"):
            folder = make_pack(root, name, "protocol: systemone\nweights: model.gguf\n")
            (folder / "model.gguf").write_bytes(b"x")
        daemon = daemon_mod.Daemon(settings_for(db, packs_dir=str(root), backends=("zzz", "aaa")))

        started: list[str] = []
        original = runtime.start

        def fake_start(pack, **kw):
            if pack.name == "zzz":
                raise RuntimeError("zzz: 启动脚本退出（exit 1）")   # the VRAM gate said no
            started.append(pack.name)
            return {}

        runtime.start = fake_start
        try:
            daemon.prepare(daemon.settings)
        finally:
            runtime.start = original
        check_eq(started, ["aaa"], "a head that refuses to start falls through to the next entry in the chain")
        check_eq([p.name for p in daemon._auto_started], ["aaa"], "release only stops what this pass actually started")
    finally:
        remove(db)
        import shutil

        shutil.rmtree(root, ignore_errors=True)


# --------------------------------------------------------------------------- pass wiring

@case
def test_prepare_runs_before_the_chain_but_only_when_there_is_work():
    db = fresh_db()
    try:
        store = Store(db)
        store.add_event("决定", "一条事件")
        store.close()

        seen: list[str] = []

        def prepare(_settings):
            seen.append("prepare")

        cfg = settings_for(db, url="")  # empty url -> the pass stops at jev-unavailable
        result = worker.run_once(cfg, prepare=prepare)
        check_eq(seen, ["prepare"], "called once when there is work")
        check_eq(result.get("skipped"), "jev-unavailable", "and the pass really ran")

        seen.clear()
        empty = fresh_db()
        try:
            idle = worker.run_once(settings_for(empty, url=""), prepare=prepare)
        finally:
            remove(empty)
        check_eq(idle.get("skipped"), "idle", "nothing new")
        check_eq(seen, [], "no work -> no backend started")
    finally:
        remove(db)


@case
def test_pass_result_names_the_backend():
    import eventmem_core.nightly as nightly

    class Provider:
        active_name = "lev-4b"

        def available(self):
            return True

        def decide_choice(self, state, questions):
            return None

    class Store:
        def recent_events(self, since):
            return [{"id": 1, "ts": 1.0, "kind": "决定", "text": "只有一条",
                     "project_id": None, "session": "s1"}]

    result = nightly.build_edges(Store(), Provider(), 0)
    check_eq(result.get("backend"), "lev-4b", "the pass reports which backend answered")
    check_eq(result.get("skipped"), None, "one lone event is a valid (empty) pass")


@case
def test_projects_rank_endpoint():
    from eventmem_core.settings import apply

    db = fresh_db()
    tmp_front = tempfile.mkdtemp(prefix="eventmem-rank-front-")
    try:
        front_root = Path(tmp_front)
        sfile = front_root / "projects" / "小主机" / "summary.md"
        sfile.parent.mkdir(parents=True)
        sfile.write_text("家庭服务器", encoding="utf-8")

        settings = apply(settings_for(db), {
            "front_memory_root": tmp_front,
            "recall": {"project_centroid_recent": 2},
        })
        daemon = daemon_mod.Daemon(settings)
        with running_server(daemon) as api:
            for i in range(12):
                name = "小主机" if i == 0 else f"Proj{i:02d}"
                status, _ = api.request("/api/mem/projects", method="POST", body={"name": name})
                check_eq(status, 200, f"create {name}")

            # Blank or missing query -> 400
            status, bad = api.request("/api/mem/projects/rank", method="POST", body={"query": "   "})
            check_eq(status, 400, "blank query is 400")
            check("query" in bad["error"], bad)

            # Default limit is 5
            status, default_res = api.request("/api/mem/projects/rank", method="POST",
                                              body={"query": "小主机 磁盘"})
            check_eq(status, 200, "rank default limit")
            projects = default_res["projects"]
            check_eq(len(projects), 5, "default limit is 5")
            check_eq(projects[0]["name"], "小主机", "lexical match ranks first")
            check_eq(projects[0]["summary"], "家庭服务器", "summary included")
            check_eq(projects[0]["lexical"], 0.35, "lexical score")
            check_eq(projects[0]["score"], 0.35, "lexical-only score without vector")
            check_eq(sorted(projects[0].keys()), ["count", "lexical", "name", "score", "summary"],
                     "exact response fields")

            # Requested limit > 10 is capped at 10; limit <= 0 clamps to 1
            status, capped = api.request("/api/mem/projects/rank", method="POST",
                                         body={"query": "小主机", "limit": 99})
            check_eq(status, 200, "capped rank")
            check_eq(len(capped["projects"]), 10, "limit capped at 10")

            status, min_lim = api.request("/api/mem/projects/rank", method="POST",
                                          body={"query": "小主机", "limit": 0})
            check_eq(status, 200, "min clamped rank")
            check_eq(len(min_lim["projects"]), 1, "limit clamped to >= 1")

            # Verify daemon invokes mem.rank_projects(query, limit=limit, policy=self.settings.recall)
            seen_calls = []
            mem = daemon.mem()
            orig_rank = mem.rank_projects

            def spy_rank(query, *, limit=None, policy=None, **kw):
                seen_calls.append((query, limit, policy))
                return orig_rank(query, limit=limit, policy=policy, **kw)

            mem.rank_projects = spy_rank
            status, _ = api.request("/api/mem/projects/rank", method="POST",
                                    body={"query": "小主机", "limit": 3})
            check_eq(status, 200, "spy rank")
            check_eq(len(seen_calls), 1, "called once")
            check_eq(seen_calls[0][0], "小主机", "query passed")
            check_eq(seen_calls[0][1], 3, "limit passed")
            check(seen_calls[0][2] is daemon.settings.recall, "settings.recall passed")
    finally:
        import shutil
        shutil.rmtree(tmp_front, ignore_errors=True)
        remove(db)


@case
def test_recall_http_project_context_requires_unambiguous_nomination():
    from eventmem_core.settings import apply

    class Encoder:
        def encode(self, text, is_query=False):
            if is_query:
                return [1.0, 0.0]
            scores = {"[Alpha]": 0.50, "[Beta]": 0.46}
            score = scores.get(text)
            return [score, (1.0 - score * score) ** 0.5] if score is not None else None

    db = fresh_db()
    with tempfile.TemporaryDirectory(prefix="eventmem-context-test-") as root:
        daemon = daemon_mod.Daemon(apply(settings_for(db), {"front_memory_root": root}))
        mem = daemon.mem()
        mem._encoder = Encoder()
        try:
            mem.add_project("Alpha")
            mem.add_project("Beta")
            mem.front.write_context("Alpha", "Alpha private project context")
            mem.front.write_context("Beta", "Beta private project context")
            with running_server(daemon) as api:
                status, ambiguous = api.request("/api/mem/recall", method="POST",
                                                body={"query": "unrelated question", "session": "ambiguous"})
                check_eq(status, 200, "recall returns normally")
                check_eq(ambiguous["context_project"], "", "small score gap rejects nomination")
                check_eq(ambiguous["project_context"], "", "no project context is injected")
                check("Alpha" in ambiguous["hint"], "candidate list remains available")

                status, explicit = api.request("/api/mem/recall", method="POST",
                                               body={"query": "check Alpha", "session": "explicit"})
                check_eq(status, 200, "explicit recall returns normally")
                check_eq(explicit["context_project"], "Alpha", "unique exact name nominates")
                check("Alpha private project context" in explicit["project_context"], "selected context is injected")
                check_eq(explicit["context_bound"], False, "nomination is not session binding")
                check_eq(mem.session_project("explicit"), "", "suggestion does not bind")

                # Repeat recall in same session skips duplicate project_context.
                status, explicit2 = api.request("/api/mem/recall", method="POST",
                                                body={"query": "check Alpha again", "session": "explicit"})
                check_eq(status, 200, "second explicit recall returns normally")
                check_eq(explicit2["context_project"], "Alpha", "context_project stays populated")
                check_eq(explicit2["project_context"], "", "duplicate project_context is suppressed")

                # Binding the same unchanged project does not re-inject the same body.
                mem.set_session_project("explicit", "Alpha")
                status, explicit_bound = api.request("/api/mem/recall", method="POST",
                                                     body={"query": "unrelated", "session": "explicit"})
                check_eq(status, 200, "bound recall returns normally")
                check_eq(explicit_bound["context_bound"], True, "bound flag flips true")
                check_eq(explicit_bound["project_context"], "", "unchanged body stays deduplicated on bind")

                # Reset restores full project_context.
                status, explicit_reset = api.request("/api/mem/recall", method="POST",
                                                     body={"query": "unrelated", "session": "explicit", "reset": True})
                check_eq(status, 200, "reset recall returns normally")
                check("Alpha private project context" in explicit_reset["project_context"], "reset re-injects project_context")

                # Editing context.md re-injects without reset.
                mem.front.write_context("Alpha", "Alpha updated project context")
                status, explicit_edited = api.request("/api/mem/recall", method="POST",
                                                      body={"query": "unrelated", "session": "explicit"})
                check_eq(status, 200, "edited recall returns normally")
                check("Alpha updated project context" in explicit_edited["project_context"], "updated context re-injects")

                mem.set_session_project("bound", "Beta")
                status, bound = api.request("/api/mem/recall", method="POST",
                                            body={"query": "unrelated question", "session": "bound"})
                check_eq(status, 200, "bound recall returns normally")
                check_eq(bound["context_project"], "Beta", "bound session retains its context")
                check_eq(bound["context_bound"], True, "bound context marked correctly")
                check("Beta private project context" in bound["project_context"], "bound context is injected")
        finally:
            mem.close()
    remove(db)


@case
def recall_time_arguments_are_validated_with_400():
    """时间查询参数非法必须 400 并带 error；合法组合必须 200。"""
    db = fresh_db()
    daemon = daemon_mod.Daemon(settings_for(db))
    mem = daemon.mem()
    try:
        with running_server(daemon) as api:
            bad = [
                {"query": "x", "after": "not-a-date"},
                {"query": "x", "before": "2026-13-45"},
                {"query": "x", "around": "yesterday"},
                {"query": "x", "window_days": 0},
                {"query": "x", "window_days": "abc"},
                {"query": "x", "include_stale": "yes"},
                {"query": "x", "after": "2026-05-02", "before": "2026-05-01"},
            ]
            for body in bad:
                status, payload = api.request("/api/mem/recall", method="POST", body=body)
                check_eq(status, 400, f"非法参数必须 400: {body}")
                check(isinstance(payload.get("error"), str),
                      f"400 要带 error 文本: {body} -> {payload}")
            status, ok = api.request("/api/mem/recall", method="POST", body={
                "query": "x", "after": "2026-05-01", "before": "2026-05-02",
                "window_days": 3, "include_stale": True})
            check_eq(status, 200, f"合法时间参数必须 200: {ok}")
    finally:
        mem.close()
        remove(db)


@case
def test_v071_batch_dream_ssrf_and_env_allowlist() -> None:
    from eventmem_core.daemon import _Handler, _reject_metadata_ssrf, _is_blocked_dream_api_key_env
    assert _Handler._host_is_loopback("127.0.0.2")
    assert _Handler._is_loopback_host("127.0.0.2:9123")
    assert _Handler._host_is_loopback("::1")
    assert not _Handler._is_loopback_host("evil.example:9123")
    for bad in ("http://169.254.169.254/latest/meta-data/", "http://metadata.google.internal/computeMetadata/v1/", "http://0.0.0.0:8080/"):
        try:
            _reject_metadata_ssrf(bad)
        except ValueError:
            pass
        else:
            raise AssertionError(f"expected SSRF guard to block {bad}")
    _reject_metadata_ssrf("http://127.0.0.1:1234/v1")
    _reject_metadata_ssrf("http://192.168.1.10:1234/v1")
    assert _is_blocked_dream_api_key_env("AWS_SECRET_ACCESS_KEY")
    assert _is_blocked_dream_api_key_env("GITHUB_TOKEN")
    assert not _is_blocked_dream_api_key_env("OPENAI_API_KEY")
    assert not _is_blocked_dream_api_key_env("DRAFT_ENV")


@case
def test_p1_p2_daemon_security_and_id_guards() -> None:
    import http.client
    assert daemon_mod.is_loopback_host("::ffff:127.0.0.1")
    assert not daemon_mod.is_loopback_host("::ffff:8.8.8.8")
    db = fresh_db()
    try:
        d = daemon_mod.Daemon(settings_for(db), api_token="secret-token")
        status, body = d.mem_graph_event({"id": True, "text": "nope"})
        check_eq(status, 400, f"bool id rejected, got {status}: {body}")

        # Non-/api/* POST must return 404 without calling _read_body
        with running_server(d) as api:
            conn = http.client.HTTPConnection("127.0.0.1", api.port, timeout=5)
            conn.request("POST", "/nonexistent", body=b"{not-json",
                         headers={"Content-Type": "application/json", "Content-Length": "9"})
            resp = conn.getresponse()
            resp.read()
            check_eq(resp.status, 404, f"non-api POST rejected before body parse: {resp.status}")
            conn.close()
    finally:
        remove(db)

def main() -> int:
    passed = failed = skipped = 0
    for fn in CASES:
        try:
            fn()
        except Skip as exc:
            skipped += 1
            print(f"SKIP {fn.__name__}: {exc}")
        except Exception:
            failed += 1
            print(f"FAIL {fn.__name__}")
            traceback.print_exc()
        else:
            passed += 1
            print(f"PASS {fn.__name__}")
    print(f"PASS {passed} / FAIL {failed}" + (f" / SKIP {skipped}" if skipped else ""))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
